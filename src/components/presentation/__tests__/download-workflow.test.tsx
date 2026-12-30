import './init-presentation-i18n';
import { createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as React from 'react';

import { PresentationAPIError } from '../presentation-client';
import SlidesWorkflow from '../SlidesWorkflow';

import type { SlidesWorkflowProps } from '../SlidesWorkflow';

jest.mock('../ServerSlideCanvas', () => ({
  __esModule: true,
  default: () => <div>Server scene</div>,
  ServerSlideSceneProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../SlideGenerationSetup', () => ({ __esModule: true, default: () => null }));
jest.mock('../PresentationFeedback', () => ({ __esModule: true, default: () => null }));
jest.mock('../presentation-client', () => ({
  PresentationAPIError: class extends Error {
    constructor(message: string, _code: string, public status: number, public retryable = false) {
      super(message);
    }
  },
}));
jest.mock('@mui/material/Dialog', () => ({
  __esModule: true,
  default: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? <div role='presentation' tabIndex={-1}><div role='dialog'>{children}</div></div> : null,
}));
jest.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipContent: () => null,
}));

function props(download: jest.Mock, id = 'deck-one'): SlidesWorkflowProps {
  const source = {
    pageId: 'page',
    title: 'Page',
    revision: 'revision',
    kind: 'document' as const,
    blocks: [],
    properties: [],
    warnings: [],
  };
  const style = {
    id: 'theme',
    name: 'Theme',
    description: '',
    color: '#000000',
    background: '#ffffff',
    font: 'Arial',
    footer: '',
    guidelines: '',
  };
  const plan = {
    title: 'Deck',
    slides: [
      {
        id: 'slide',
        title: 'Title',
        message: 'Message',
        layout: 'title' as const,
        points: [],
        sourceIds: ['page'],
        notes: '',
        warnings: [],
      },
    ],
  };

  return {
    snapshot: source,
    options: { audience: '', instructions: '', includeProperties: false, allowWebSearch: false },
    onOptions: jest.fn(),
    styles: [style],
    style,
    onStyle: jest.fn(),
    plan,
    stage: 'preview',
    onStage: jest.fn(),
    onGenerate: jest.fn(),
    onSource: jest.fn(),
    onStyles: jest.fn(),
    canGenerate: true,
    canRegenerate: true,
    onUpgrade: jest.fn(),
    sourceChanged: false,
    origin: 'Saved',
    exportReady: true,
    onDownload: download,
    scope: { workspaceId: 'workspace', pageId: 'page' },
    activeDeck: { id, version: 1, plan, style, sourceRevision: 'revision', createdAt: '', source },
  };
}

beforeEach(() => {
  let id = 0;

  Object.defineProperty(global.crypto, 'randomUUID', { configurable: true, value: () => `request-${++id}` });
});

test('keeps speaker notes and export controls without the technical source-version footer', () => {
  render(<SlidesWorkflow {...props(jest.fn())} />);
  expect(screen.getByText('Sources & speaker notes')).toBeTruthy();
  expect(screen.getByText('Export PPTX')).toBeTruthy();
  expect(screen.queryByText(/Source version |Preview and editable PowerPoint use the same slide layouts/)).toBeNull();
});

test('the notes from the import of a template stay out of the download', () => {
  const input = props(jest.fn());

  render(<SlidesWorkflow {...input} style={{ ...input.style, compatibilityWarnings: ['A video was left out.'] }} />);
  fireEvent.click(screen.getByText('Export PPTX'));
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(screen.queryByText('A video was left out.')).toBeNull();
});

test('saved page links wait for the current page while saved web links open immediately', () => {
  const input = props(jest.fn());
  const deck = input.activeDeck!;
  const citations = {
    page: { documentTitle: 'Report', excerpt: 'Original wording' },
    web: { documentTitle: 'Web', excerpt: 'External report', url: 'https://example.com' },
  };
  const scene = {
    id: deck.id, version: deck.version, workspaceId: 'workspace', value: { citations, slides: [] },
  } as unknown as typeof deck.scene;
  const plan = { ...deck.plan, slides: [{ ...deck.plan.slides[0], sourceIds: ['page', 'web'] }] };
  const preview = (loadingSources: boolean) => (
    <SlidesWorkflow {...input} activeDeck={{ ...deck, scene, plan }} plan={plan} loadingSources={loadingSources} />
  );
  const { rerender } = render(preview(true));

  fireEvent.click(screen.getByText('Sources & speaker notes'));
  const page = screen.getByLabelText('Open source 1');

  fireEvent.click(page);
  expect(input.onSource).not.toHaveBeenCalled();
  expect(page.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(screen.getByLabelText('Open source 2'));
  expect(input.onSource).toHaveBeenCalledWith('web');
  rerender(preview(false));
  fireEvent.click(screen.getByLabelText('Open source 1'));
  expect(input.onSource).toHaveBeenLastCalledWith('page');
});

describe('speaker notes', () => {
  const table = 'Region | Revenue | Owner\nNorthern region | $180,000 | Finance operations';
  const warning = 'Some cells were shortened. The full table is in the speaker notes.';

  const shown = (...texts: string[]) => texts.map((text, i) => ({ kind: 'text', id: `text-${i}`, text }));

  function notes(plan: string, scene?: string, elements: object[] = []) {
    const input = props(jest.fn());
    const deck = input.activeDeck!;
    const slide = { ...deck.plan.slides[0], notes: plan };
    const value = { slides: [{ id: slide.id, elements, notes: scene, warnings: [warning] }] };
    const { container } = render(
      <SlidesWorkflow
        {...input}
        plan={{ ...deck.plan, slides: [slide] }}
        activeDeck={{
          ...deck,
          scene: scene === undefined ? undefined
            : { id: deck.id, version: 1, workspaceId: 'workspace', value } as unknown as typeof deck.scene,
        }}
      />
    );

    return [...container.querySelectorAll('.ps-notes')].map((paragraph) => paragraph.textContent);
  }

  // Cloud puts the title, message and points ahead of the notes of a slide with a chart, a table,
  // a picture or a template.
  const copy = 'Access comes first\nAccess: 15 accounts, search: 12 accounts\nCounts can overlap\n\n';
  const chart = [
    ...shown('Access comes first', 'Access: 15 accounts,\nsearch: 12 accounts', 'Note\nCounts can overlap'),
    { kind: 'chart', id: 'chart' },
  ];

  test('start with what the presenter says, not with a copy of the slide', () => {
    const talk = 'Say that access comes first.\n\nThen ask for the pilot.';

    expect(notes(talk, copy + talk, chart)).toEqual(['Say that access comes first.', 'Then ask for the pilot.']);
  });

  test('end with the text that the slide does not show', () => {
    const talk = 'Say that access comes first.';
    const web = 'External sources:\nhttps://example.com (retrieved 2026-12-22)';

    expect(notes(talk, `${copy}${talk}\nThe sample is small\n\n${web}`, chart.slice(0, 2)))
      .toEqual([talk, 'Counts can overlap', 'The sample is small', web]);
  });

  test('hold the full table that the slide had no room for, as in the exported file', () => {
    expect(notes('', `Revenue by region\n\n\n\n${table}`, shown('Revenue by region'))).toEqual([table]);
    expect(screen.getByText(warning)).toBeTruthy();
  });

  test('come from the plan while there is no scene', () => {
    expect(notes('Open with the request.\n\nThen show the budget.')).toEqual(['Open with the request.', 'Then show the budget.']);
  });

  test.each(['', '\n\n', copy])('say so when the slide has none (%j)', (scene) => {
    expect(notes('', scene, chart)).toEqual(['No speaker notes.']);
  });
});

test('uncertain export retries retain identity but switching artifact starts a new request', async () => {
  const download = jest.fn().mockRejectedValue(new Error('Connection lost'));
  const view = render(<SlidesWorkflow {...props(download)} />);

  fireEvent.click(screen.getByText('Export PPTX'));
  fireEvent.click(screen.getByText('Download PowerPoint (.pptx)'));
  await waitFor(() => expect(screen.getByText('Retry download')).toBeTruthy());
  fireEvent.click(screen.getByText('Retry download'));
  await waitFor(() => expect(download).toHaveBeenCalledTimes(2));
  expect(download.mock.calls[0][0]).toBe(download.mock.calls[1][0]);
  view.rerender(<SlidesWorkflow {...props(download, 'deck-two')} />);
  fireEvent.click(screen.getByText('Download PowerPoint (.pptx)'));
  await waitFor(() => expect(download).toHaveBeenCalledTimes(3));
  expect(download.mock.calls[2][0]).not.toBe(download.mock.calls[0][0]);
});

test.each([
  ['a lost connection resumes the same request', new PresentationAPIError('No connection.', 'TRANSPORT_ERROR', 0, true), true],
  ['a failed job starts another one', new PresentationAPIError('No file was made.', 'GENERATION_FAILED', 409), false],
  ['a refusal cannot help', new PresentationAPIError('No access.', 'SOURCE_ACCESS_DENIED', 403), false],
])('a retry after %s, and the dialog says no more than that', async (_, error, resumes) => {
  render(<SlidesWorkflow {...props(jest.fn().mockRejectedValue(error))} />);
  fireEvent.click(screen.getByText('Export PPTX'));
  fireEvent.click(screen.getByText('Download PowerPoint (.pptx)'));
  await screen.findByText('Retry download');
  expect(screen.getByText(new RegExp(error.message)).textContent)
    .toBe(error.message + (resumes ? ' Retry resumes the same download request.' : ''));
});

test('the downloaded file is named after the deck', async () => {
  const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  const links = click.mock.instances as unknown as HTMLAnchorElement[];

  Object.assign(URL, { createObjectURL: () => 'blob:deck', revokeObjectURL: jest.fn() });
  const input = props(jest.fn().mockResolvedValue({ blob: new Blob(['pptx']), fileName: 'presentation-3f0c.pptx' }));

  render(<SlidesWorkflow {...input} plan={{ ...input.plan!, title: 'Q1 roadmap: SSO/access' }} />);
  fireEvent.click(screen.getByText('Export PPTX'));
  fireEvent.click(screen.getByText('Download PowerPoint (.pptx)'));
  await waitFor(() => expect(links.map((link) => link.download)).toEqual(['Q1 roadmap SSO-access.pptx']));
  click.mockRestore();
});

test('a late cancellation from the previous deck leaves the current download retry intact', async () => {
  const download = jest.fn()
    .mockImplementationOnce(() => new Promise(() => undefined))
    .mockRejectedValue(new PresentationAPIError('No connection.', 'TRANSPORT_ERROR', 0, true));
  const view = render(<SlidesWorkflow {...props(download)} />);

  fireEvent.click(screen.getByText('Export PPTX'));
  fireEvent.click(screen.getByText('Download PowerPoint (.pptx)'));
  const [, signal, onJob] = download.mock.calls[0];

  view.rerender(<SlidesWorkflow {...props(download, 'deck-two')} />);
  expect(signal.aborted).toBe(true);
  fireEvent.click(screen.getByText('Download PowerPoint (.pptx)'));
  const retry = await screen.findByText('Retry download');

  onJob({ state: 'canceled' });
  fireEvent.click(retry);
  await screen.findByText('Retry download');
  expect(download.mock.calls[2][0]).toBe(download.mock.calls[1][0]);
});

test('confirmed canceled export releases its request identity for the next attempt', async () => {
  const download = jest.fn().mockImplementation((_id, _signal, onJob) => {
    onJob({ state: 'canceled' });
    return Promise.reject(new Error('Canceled'));
  });

  render(<SlidesWorkflow {...props(download)} />);
  fireEvent.click(screen.getByText('Export PPTX'));
  fireEvent.click(screen.getByText('Download PowerPoint (.pptx)'));
  await waitFor(() => expect(screen.getByText('Retry download')).toBeTruthy());
  fireEvent.click(screen.getByText('Retry download'));
  await waitFor(() => expect(download).toHaveBeenCalledTimes(2));
  expect(download.mock.calls[0][0]).not.toBe(download.mock.calls[1][0]);
});

test('submits an export above the former Free cap and surfaces the actual API entitlement error', async () => {
  const download = jest
    .fn()
    .mockRejectedValue(new PresentationAPIError('Your current export allowance is exhausted.', 'PPT_EXPORT_LIMIT', 402));
  const input = props(download);
  const original = input.plan!;

  input.plan = {
    ...original,
    slides: Array.from({ length: 25 }, (_, index) => ({ ...original.slides[0], id: `slide-${index}` })),
  };
  render(<SlidesWorkflow {...input} />);
  fireEvent.click(screen.getByText('Export PPTX'));
  expect(screen.queryByText(/one free|at most 12|used your free/i)).toBeNull();
  fireEvent.click(screen.getByText('Download PowerPoint (.pptx)'));
  await waitFor(() => expect(screen.getByText('Your current export allowance is exhausted.')).toBeTruthy());
  expect(download).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Upgrade to Pro' }));
  expect(input.onUpgrade).toHaveBeenCalledTimes(1);
});

test('export exhaustion offers Upgrade while leaving preview and editing available', async () => {
  const download = jest.fn();
  const input = { ...props(download), isPro: false, remainingSlides: 8, exportAvailable: false, maxExportSlides: 12 };

  render(<SlidesWorkflow {...input} />);
  fireEvent.click(screen.getByText('Export PPTX'));
  expect(screen.getByText(/one lifetime PowerPoint export/)).toBeTruthy();
  fireEvent.click(screen.getByText('Download PowerPoint (.pptx)'));
  expect(download).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Upgrade to Pro' }));
  expect(input.onUpgrade).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Back to preview'));
  expect(screen.getByText('Export PPTX')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Edit story plan' })).toBeNull();
});

test('the export warning follows the workspace cap before and after clicking download', () => {
  const download = jest.fn();
  const input = { ...props(download), isPro: false, exportAvailable: true, maxExportSlides: 1 };
  const first = input.plan!.slides[0];

  input.plan = { ...input.plan!, slides: [first, { ...first, id: 'second' }] };
  render(<SlidesWorkflow {...input} />);
  fireEvent.click(screen.getByText('Export PPTX'));
  expect(screen.getByText(/at most 1 slide\./)).toBeTruthy();
  fireEvent.click(screen.getByText('Download PowerPoint (.pptx)'));
  expect(screen.getByText(/at most 1 slide\./)).toBeTruthy();
  expect(download).not.toHaveBeenCalled();
});

test('zero generated slides remaining does not block the first export', async () => {
  const download = jest.fn().mockRejectedValue(new Error('Delivery interrupted'));
  const input = { ...props(download), isPro: false, remainingSlides: 0, canGenerate: false, exportAvailable: true, maxExportSlides: 12 };

  render(<SlidesWorkflow {...input} />);
  fireEvent.click(screen.getByText('Export PPTX'));
  fireEvent.click(screen.getByText('Download PowerPoint (.pptx)'));
  await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('button', { name: 'Upgrade to Pro' })).toBeNull();
});

test.each([[413, true, true], [413, false, false], [403, true, false], [429, true, false], [503, true, false]])('export HTTP %i upgradeRequired=%s shows Upgrade=%s', async (status, upgradeRequired, expected) => {
  const download = jest.fn().mockRejectedValue(Object.assign(new Error('Download failed'), { status, details: { upgradeRequired } }));
  const input = { ...props(download), onStatusRefresh: jest.fn() };

  render(<SlidesWorkflow {...input} />);
  fireEvent.click(screen.getByText('Export PPTX'));
  fireEvent.click(screen.getByText('Download PowerPoint (.pptx)'));
  await screen.findByText(/Download failed/);
  expect(Boolean(screen.queryByRole('button', { name: 'Upgrade to Pro' }))).toBe(expected);
  expect(input.onStatusRefresh).toHaveBeenCalledTimes(expected ? 1 : 0);
});

function presentDeck() {
  const input = props(jest.fn());
  const plan = {
    ...input.plan!,
    slides: Array.from({ length: 3 }, (_, index) => ({ ...input.plan!.slides[0], id: `slide-${index}` })),
  };

  render(<SlidesWorkflow {...input} plan={plan} initialAction='present' />);
  return screen.getByRole('button', { name: 'Exit presentation' }).closest<HTMLElement>('.ps-presenter')!;
}

test.each(['Exit presentation', 'Previous slide', 'Next slide', 'Enter fullscreen'])(
  'Space keeps native activation on the focused %s button',
  (name) => {
    const presenter = presentDeck();

    fireEvent.keyDown(presenter, { key: 'ArrowRight' });
    expect(presenter.textContent).toContain('2 / 3');
    const button = screen.getAllByRole('button', { name }).at(-1)!;
    const event = createEvent.keyDown(button, { key: ' ', code: 'Space', cancelable: true });

    button.focus();
    fireEvent(button, event);
    expect(event.defaultPrevented).toBe(false);
    expect(presenter.textContent).toContain('2 / 3');
  }
);

test('unhandled presentation keys still navigate from the slide surface', () => {
  const presenter = presentDeck();

  fireEvent.keyDown(presenter, { key: ' ' });
  expect(presenter.textContent).toContain('2 / 3');
  fireEvent.keyDown(presenter, { key: 'PageDown' });
  expect(presenter.textContent).toContain('3 / 3');
  fireEvent.keyDown(screen.getByRole('button', { name: 'Exit presentation' }), { key: 'ArrowLeft' });
  expect(presenter.textContent).toContain('2 / 3');
});

test('arrows still navigate when the dialog takes focus from a disabled slide button', () => {
  const presenter = presentDeck();
  const container = presenter.closest<HTMLElement>('[role="presentation"]')!;

  container.focus();
  fireEvent.keyDown(container, { key: 'ArrowRight' });
  expect(presenter.textContent).toContain('2 / 3');
});

test('handled events, modifier shortcuts and another dialog leave the presented slide alone', () => {
  const presenter = presentDeck();
  const handled = createEvent.keyDown(presenter, { key: 'ArrowRight', cancelable: true });

  handled.preventDefault();
  fireEvent(presenter, handled);
  for (const modifier of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey', 'isComposing'])
    fireEvent.keyDown(presenter, { key: 'ArrowRight', [modifier]: true });
  const other = render(
    <div role='dialog'>
      <p>Another dialog</p>
    </div>
  );

  fireEvent.keyDown(screen.getByText('Another dialog'), { key: 'PageDown' });
  expect(presenter.textContent).toContain('1 / 3');
  other.unmount();
});
