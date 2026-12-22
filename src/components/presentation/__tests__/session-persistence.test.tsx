import { act, fireEvent, render, screen } from '@testing-library/react';
import * as React from 'react';

import {
  createGenerationRunner, getSession, loadPresentation, loadSourceSnapshot, PresentationAPIError, resumeSlideGeneration,
  saveSession,
} from '../presentation-client';
import PresentationStudio from '../PresentationStudio';
import { serverOptions, themeToStyle } from '../server-adapter';
import * as reuseClient from '../useReusableGeneration';

import type { PresentationSession, StoredSession, Theme } from '../server-contract';
import type { SlidesWorkflowProps } from '../SlidesWorkflow';
import type { GenerationOptions, PageSnapshot, SavedDeck } from '../types';

jest.mock('@/application/services/js-services/http', () => ({ getAxiosInstance: () => undefined }));
jest.mock('@/application/session/token', () => ({ captureTokenSession: () => ({}), isTokenSessionCurrent: () => true }));
// Real option and style projections, so a restored session serializes exactly as it would in the app.
jest.mock('../presentation-client', () => ({
  ...jest.requireActual('../server-adapter'),
  PresentationAPIError: jest.requireActual('../server-client').PresentationAPIError,
  createGenerationRunner: jest.fn(),
  loadPresentation: jest.fn(),
  loadSavedDeck: jest.fn(),
  loadSourceSnapshot: jest.fn(),
  editMap: jest.fn(),
  exportDeck: jest.fn(),
  resumeSlideGeneration: jest.fn(),
  getSession: jest.fn(),
  saveSession: jest.fn(),
}));
jest.mock('../SlidesWorkflow', () => ({
  __esModule: true,
  default: (props: SlidesWorkflowProps) => (
    <div>
      <span data-testid='design'>{props.options.designMode}</span>
      <span data-testid='style'>{props.style.id}</span>
      <span data-testid='saved-styles'>{props.styles.filter((style) => style.serverStyle).map((style) => style.id).join(',')}</span>
      <button onClick={() => props.onStyle(mockReviewedTemplate)}>Save reviewed template</button>
      <button disabled={!props.canGenerate} onClick={() => props.onGenerate()}>
        Generate
      </button>
      <span data-testid='brief'>{props.options.instructions}</span>
      <button onClick={() => props.onOptions({ ...props.options, allowWebSearch: true })}>Allow web search</button>
      <button onClick={() => props.onOptions({ ...props.options, templateReuse: 'style-only' })}>Use the style only</button>
      <button onClick={() => props.onOptions({ ...props.options, instructions: 'Six slides', instructionsEnabled: true })}>Type a brief</button>
      <button onClick={() => props.onOptions({ ...props.options, instructions: '', instructionsEnabled: true })}>Clear the brief</button>
      <button onClick={() => props.onOptions({ ...props.options, audience: 'Auto', tone: 'persuasive', preconfigure: true })}>Set the tone</button>
      <button onClick={() => props.onOptions({ ...props.options, instructions: '🙂'.repeat(1000) })}>Shorten instructions</button>
      <button
        onClick={() => {
          props.onOptions({ ...props.options, designMode: 'auto' });
          props.onStyle(themeToStyle(themes[0]));
        }}
      >
        Switch design mode and theme
      </button>
    </div>
  ),
}));
jest.mock('../DocumentPresenter', () => ({ __esModule: true, default: () => null, BlockContent: () => null }));
jest.mock('../DocumentContentProvider', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../DocumentOutline', () => ({
  DocumentOutlineContext: jest.requireActual<typeof import('react')>('react').createContext({}),
}));
jest.mock('../document-outline', () => ({ documentOutline: () => ({ headings: [] }) }));
jest.mock('../source', () => ({ flattenBlocks: () => [], splitDocument: () => [] }));
jest.mock('../mindmap-references', () => ({ resolveMapReferences: () => new Map() }));
jest.mock('../MindMapViewer', () => ({ __esModule: true, default: () => null }));
jest.mock('../StyleSettings', () => ({ __esModule: true, default: () => null }));
jest.mock('../ui', () => ({
  Action: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
  Notice: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
jest.mock('../PresentationPaywall', () => ({ __esModule: true, default: () => null }));
jest.mock('@mui/material/Dialog', () => ({ __esModule: true, default: () => null }));

const theme = (id: string): Theme => ({
  id,
  name: id,
  description: '',
  color: '#112233',
  background: '#ffffff',
  textColor: '#112233',
  font: 'Arial',
  bodyFont: 'Arial',
  footer: '',
  palette: [],
  guidelines: '',
});
const themes = [theme('first'), theme('chosen')];
const mockReviewedTemplate = {
  ...themeToStyle(themes[0]), id: 'saved-template', templateName: 'Brand', serverVersion: 2,
  serverStyle: { reference: { id: 'saved-template', version: 2 }, theme: themes[0], templateSlides: [] },
};
const status = {
  plan: 'paid',
  promptBundleVersion: 'bundle',
  remainingSlides: 20,
  maxSlides: 20,
  themes,
  usage: { freeSlides: 0, reservedSlides: 0, freeExports: 0, reservedExports: 0 },
  aiResponses: { accountingReady: true, limit: null, remaining: null },
};
const source = {
  pageId: 'page',
  title: 'Source',
  revision: 'revision',
  kind: 'document',
  blocks: [],
  properties: [],
  warnings: [],
  serverSource: { revision: 'revision' },
} as unknown as PageSnapshot;
const options: GenerationOptions = {
  designMode: 'theme',
  audience: '',
  instructions: '',
  includeProperties: true,
  allowWebSearch: false,
};

function stored(themeId: string): StoredSession {
  const payload: PresentationSession = {
    artifact: null,
    narrative: null,
    // A built-in theme has no style reference; its identity is in the options.
    style: null,
    options: { ...serverOptions(options), design: 'theme', themeId },
    mapStyle: { structure: 'right-facing', branchLine: 'rounded' },
  };

  return { workspaceId: 'workspace', actorId: 'user', revision: 3, updatedAt: '', payload };
}

const open = () => render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={source} canWrite />);
// Renders scheduled inside an async act wait for it to end, so settle them before moving the clock;
// otherwise a debounce scheduled by the load would only start after the time it should have fired in.
const advance = async (ms: number) => {
  await act(async () => undefined);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  jest.mocked(loadSourceSnapshot).mockResolvedValue(source);
  jest
    .mocked(saveSession)
    .mockImplementation(async (_scope, revision, payload) => ({ ...stored('first'), revision: revision + 1, payload }));
});
afterEach(() => jest.useRealTimers());

test('legacy preset sessions use automatic design in setup without rewriting the saved style', async () => {
  jest
    .mocked(loadPresentation)
    .mockResolvedValue({ status, session: stored('chosen'), styles: [], warnings: [] } as never);
  open();
  await advance(2000);
  expect(screen.getByTestId('design').textContent).toBe('auto');
  expect(screen.getByTestId('style').textContent).toBe('');
  expect(saveSession).not.toHaveBeenCalled();
});

test('reviewing an uploaded template immediately adds it to the studio catalog and saves its version', async () => {
  jest.mocked(loadPresentation).mockResolvedValue({ status, session: stored('first'), styles: [], warnings: [] } as never);
  open();
  await advance(1000);
  fireEvent.click(screen.getByText('Save reviewed template'));
  await advance(1000);
  expect(screen.getByTestId('saved-styles').textContent).toBe('saved-template');
  expect(jest.mocked(saveSession).mock.calls[0][2].style).toEqual({ id: 'saved-template', version: 2 });
});

test('another page restores the saved imported template without writing or reviewing it again', async () => {
  const session = stored('first');

  session.payload.style = mockReviewedTemplate.serverStyle.reference;
  session.payload.options.design = 'template';
  jest.mocked(loadPresentation).mockResolvedValue({ status, session, styles: [mockReviewedTemplate], warnings: [] } as never);
  render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={{ ...source, pageId: 'another-page' }} canWrite />);
  await advance(1000);
  expect(screen.getByTestId('style').textContent).toBe('saved-template');
  expect(saveSession).not.toHaveBeenCalled();
});

test('template mode waits for a reviewed selection before looking for reusable presentations', async () => {
  const reuse = jest.spyOn(reuseClient, 'useReusableGeneration').mockReturnValue({ job: undefined, error: undefined, checking: false, refresh: jest.fn() });
  const session = stored('first');

  session.payload.options.design = 'template';
  jest.mocked(loadPresentation).mockResolvedValue({ status, session, styles: [], warnings: [] } as never);
  const view = open();

  try {
    await advance(1000);
    expect(reuse.mock.calls.at(-1)?.[1]).toBe(false);
    fireEvent.click(screen.getByText('Save reviewed template'));
    await advance(1000);
    expect(reuse.mock.calls.at(-1)?.[1]).toBe(true);
  } finally {
    view.unmount();
    reuse.mockRestore();
  }
});

test('a long restored instruction waits for correction before saving or checking reuse', async () => {
  const session = stored('first');
  const reuse = jest.spyOn(reuseClient, 'useReusableGeneration');

  session.payload.options.instructions = 'a'.repeat(1001);
  jest.mocked(loadPresentation).mockResolvedValue({ status, session, styles: [], warnings: [] } as never);
  try {
    open();
    await advance(1000);
    fireEvent.click(screen.getByText('Allow web search'));
    await advance(1000);
    expect(reuse.mock.calls.at(-1)?.[1]).toBe(false);
    expect(saveSession).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Shorten instructions'));
    await advance(1000);
    expect(reuse.mock.calls.at(-1)?.[1]).toBe(true);
    expect(saveSession).toHaveBeenCalledTimes(1);
    expect(jest.mocked(saveSession).mock.calls[0][2].options).toMatchObject({
      instructions: '🙂'.repeat(1000), allowWebSearch: true,
    });
  } finally {
    reuse.mockRestore();
  }
});

test('editing after a failed settings read does not overwrite an unknown revision', async () => {
  jest.mocked(loadPresentation).mockResolvedValue({ status, session: undefined, styles: [], warnings: [] } as never);
  open();
  await advance(2000);
  fireEvent.click(screen.getByText('Allow web search'));
  await advance(2000);
  expect(saveSession).not.toHaveBeenCalled();
});

test('a changed preference is written once', async () => {
  jest
    .mocked(loadPresentation)
    .mockResolvedValue({ status, session: stored('chosen'), styles: [], warnings: [] } as never);
  open();
  await advance(2000);
  fireEvent.click(screen.getByText('Allow web search'));
  await advance(2000);
  expect(saveSession).toHaveBeenCalledTimes(1);
  expect(jest.mocked(saveSession).mock.calls[0][1]).toBe(3);
  expect(jest.mocked(saveSession).mock.calls[0][2].options).toMatchObject({ allowWebSearch: true, themeId: null });
});

describe('another tab saves the shared settings first', () => {
  const deck: SavedDeck = {
    id: 'deck', version: 2, plan: { title: 'Deck', slides: [] }, style: themeToStyle(themes[1]),
    sourceRevision: source.revision, createdAt: '', options,
  };
  let saved: StoredSession;
  const elsewhere = (patch: Partial<PresentationSession>, updatedAt = saved.updatedAt) => {
    saved = { ...saved, updatedAt, revision: saved.revision + 1, payload: { ...saved.payload, ...patch } };
  };

  beforeEach(() => {
    saved = stored('first');
    jest.mocked(loadPresentation).mockResolvedValue({ status, session: saved, styles: [], warnings: [] } as never);
    jest.mocked(createGenerationRunner).mockReturnValue(
      jest.fn().mockResolvedValue({ deck, artifact: { id: deck.id, version: deck.version }, status })
    );
    jest.mocked(getSession).mockImplementation(async () => saved);
    jest.mocked(saveSession).mockImplementation(async (_scope, revision, payload) => {
      if (revision !== saved.revision) throw new PresentationAPIError('Changed elsewhere.', 'OPERATION_CONFLICT', 409);
      elsewhere(payload);
      return saved;
    });
  });

  test('a change is saved on top of it without a notice', async () => {
    open();
    await advance(2000);
    elsewhere({ artifact: { id: 'other-deck', version: 1 } });
    fireEvent.click(screen.getByText('Allow web search'));
    await advance(2000);
    expect(saved.payload).toMatchObject({ artifact: { id: 'other-deck', version: 1 }, options: { allowWebSearch: true } });
    expect(screen.queryByText(/changed elsewhere/i)).toBeNull();

    fireEvent.click(screen.getByText('Save reviewed template'));
    await advance(2000);
    expect(saved.payload.style).toEqual({ id: 'saved-template', version: 2 });
    expect(getSession).toHaveBeenCalledTimes(1);
  });

  describe('and this tab still shows older ones', () => {
    const settings = { ...serverOptions(options), preconfigure: false, instructionsEnabled: false };
    const brief = { instructions: 'Twelve slides for the board', instructionsEnabled: true };
    const template = { design: 'template', themeId: 'chosen' } as const;
    const imported = { ...settings, ...template };
    const press = async (...names: string[]) => {
      for (const name of names) {
        fireEvent.click(screen.getByText(name));
        await advance(2000);
      }
    };

    beforeEach(() => {
      saved.payload.options = settings;
    });

    test.each([
      ['one change', ['Allow web search'], { allowWebSearch: true }],
      ['two changes', ['Allow web search', 'Use the style only'], { allowWebSearch: true, templateReuse: 'style-only' }],
    ])('its brief and template stay after %s here', async (_, names, changed) => {
      open();
      await advance(2000);
      elsewhere({ style: { id: 'other', version: 1 }, options: { ...settings, ...brief, ...template } });
      await press(...names);
      expect(screen.getByTestId('brief').textContent).toBe('');
      expect(saved.payload.style).toEqual({ id: 'other', version: 1 });
      expect(saved.payload.options).toEqual({ ...settings, ...brief, ...template, ...changed });
    });

    test.each([
      ['a template', 'Save reviewed template', settings, null, { id: 'saved-template', version: 2 }, 'template', 'first'],
      ['automatic design', 'Switch design mode and theme', imported, { id: 'other', version: 1 }, null, 'auto', null],
    ])('%s chosen here replaces the design as a whole and nothing else', async (_, name, there, reference, style, design, themeId) => {
      saved.payload.options = imported;
      open();
      await advance(2000);
      elsewhere({ style: reference, options: { ...there, ...brief } });
      await press(name);
      expect(saved.payload.style).toEqual(style);
      expect(saved.payload.options).toEqual({ ...settings, ...brief, design, themeId });
    });

    test('a setting that was saved here and then changed there is not brought back', async () => {
      open();
      await advance(2000);
      elsewhere({ options: { ...settings, ...brief } });
      await press('Allow web search');
      elsewhere({ options: { ...saved.payload.options, allowWebSearch: false } });
      await press('Use the style only');
      expect(saved.payload.options).toEqual({ ...settings, ...brief, templateReuse: 'style-only' });
    });

    test('a setting that was switched off there again is saved when it is switched on here', async () => {
      open();
      await advance(2000);
      elsewhere({ options: { ...settings, allowWebSearch: true } });
      await press('Use the style only');
      elsewhere({ options: { ...saved.payload.options, allowWebSearch: false } });
      await press('Allow web search');
      expect(saved.payload.options).toEqual({ ...settings, templateReuse: 'style-only', allowWebSearch: true });
    });

    test('a brief cleared here is cleared', async () => {
      saved.payload.options = { ...settings, ...brief };
      open();
      await advance(2000);
      elsewhere({ options: { ...saved.payload.options, allowWebSearch: true } });
      await press('Clear the brief');
      expect(saved.payload.options).toEqual({ ...settings, instructionsEnabled: true, allowWebSearch: true });
    });

    test('a brief and a tone set here take effect after a deck without them was opened there', async () => {
      saved.payload.options = { ...settings, instructions: 'Old', instructionsEnabled: true, tone: 'educational', preconfigure: true };
      open();
      await advance(2000);
      elsewhere({ options: settings });
      await press('Type a brief', 'Set the tone');
      expect(saved.payload.options).toEqual({
        ...settings, instructions: 'Six slides', instructionsEnabled: true, tone: 'persuasive', preconfigure: true,
      });
    });

    test('a tone set here keeps the audience chosen there', async () => {
      open();
      await advance(2000);
      elsewhere({ options: { ...settings, audience: 'Executives', preconfigure: true } });
      await press('Set the tone');
      expect(saved.payload.options).toEqual({ ...settings, audience: 'Executives', tone: 'persuasive', preconfigure: true });
    });

    test.each([
      ['a setting', 'Use the style only', { ...brief, allowWebSearch: true, templateReuse: 'style-only' }],
      ['a deck', 'Generate', { instructions: '', allowWebSearch: false, templateReuse: 'auto' }],
    ])('a failed save of %s is made good by the next change', async (_, name, kept) => {
      open();
      await advance(2000);
      elsewhere({ options: { ...settings, ...brief } });
      await press('Allow web search');
      jest.mocked(saveSession).mockRejectedValueOnce(new Error('No connection.'));
      await press(name, 'Set the tone');
      expect(saved.payload.options).toMatchObject({ ...kept, tone: 'persuasive' });
    });

    test.each([
      ['are saved with the first change', false, { id: 'saved-template', version: 2 }, { instructions: 'Four slides', design: 'template', themeId: 'first' }],
      ['give way to those that were saved there', true, null, { ...brief, design: 'auto', themeId: null }],
    ])('the settings of a restored deck %s', async (_, conflict, style, kept) => {
      const restored = {
        ...deck, style: mockReviewedTemplate, options: { ...options, designMode: 'template', instructions: 'Four slides' },
      };

      jest.mocked(loadPresentation).mockResolvedValue({ status, session: saved, styles: [], warnings: [], deck: restored } as never);
      open();
      await advance(2000);
      if (conflict) elsewhere({ options: { ...settings, ...brief } });
      await press('Allow web search');
      expect(saved.payload.style).toEqual(style);
      expect(saved.payload.options).toMatchObject({ ...kept, allowWebSearch: true });
    });

    test('a saved template that could not be read stays', async () => {
      saved.payload = { ...saved.payload, style: { id: 'other', version: 1 }, options: imported };
      open();
      await advance(2000);
      await press('Allow web search');
      expect(saved.payload.style).toEqual({ id: 'other', version: 1 });
      expect(saved.payload.options).toEqual({ ...imported, allowWebSearch: true });
    });

    test('the brief stays when this tab followed a job and shows no settings', async () => {
      saved.payload.options = { ...settings, ...brief };
      jest.mocked(loadPresentation).mockResolvedValue({
        status: { ...status, slideJobId: 'job' }, session: saved, styles: [], warnings: [],
      } as never);
      jest.mocked(resumeSlideGeneration).mockRejectedValue(new Error('The job failed.'));
      open();
      await advance(2000);
      expect(screen.getByTestId('brief').textContent).toBe('');
      await press('Allow web search');
      expect(saved.payload.options).toEqual({ ...settings, ...brief, allowWebSearch: true });
    });

    test.each([
      ['could not read it', undefined, ['Allow web search', 'presentation.retry', 'Use the style only']],
      ['found nothing saved', null, ['presentation.retry', 'Allow web search', 'Use the style only']],
    ])('the brief stays when this tab at first %s', async (_, session, names) => {
      saved.payload.options = { ...settings, ...brief };
      jest.mocked(loadPresentation)
        .mockResolvedValueOnce({ status, session, styles: [], warnings: [], unreadable: 'A template is missing.' } as never)
        .mockResolvedValueOnce({ status, session: saved, styles: [], warnings: [], unreadable: '' } as never);
      open();
      await advance(2000);
      await press(...names);
      expect(saved.payload.options).toEqual({ ...settings, ...brief, allowWebSearch: true, templateReuse: 'style-only' });
    });

    test('a deck opened here takes over its own settings, also from a change that was not saved yet', async () => {
      open();
      await advance(2000);
      elsewhere({ options: { ...settings, ...brief } });
      fireEvent.click(screen.getByText('Allow web search'));
      await press('Generate', 'Use the style only');
      expect(saved.payload.artifact).toEqual({ id: 'deck', version: 2 });
      expect(saved.payload.options).toMatchObject({ instructions: '', allowWebSearch: false, templateReuse: 'style-only' });
    });

    test('a mind map selected here changes no setting', async () => {
      const map = { nodes: [], warnings: [] };
      const artifact = { id: 'map', version: 1, content: map, createdAt: '2026-12-23T10:00:00Z', mapStyle: saved.payload.mapStyle };
      let finish!: (result: unknown) => void;

      jest.mocked(createGenerationRunner).mockReturnValue(jest.fn(() => new Promise((resolve) => (finish = resolve))) as never);
      render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={source} initialMode='mindmap' canWrite />);
      await advance(2000);
      elsewhere({ options: { ...settings, ...brief } });
      await act(async () => finish({ map, artifact, status }));
      await advance(2000);
      expect(saved.payload.narrative).toEqual({ id: 'map', version: 1 });
      expect(saved.payload.options).toEqual({ ...settings, ...brief });
    });
  });

  test('the deck that both tabs followed is not saved twice', async () => {
    open();
    await advance(2000);
    elsewhere({ artifact: { id: 'deck', version: 2 }, options: serverOptions(options, deck.style) });
    fireEvent.click(screen.getByText('Generate'));
    await advance(2000);
    expect(saveSession).toHaveBeenCalledTimes(1);
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/changed elsewhere/i)).toBeNull();
  });

  const laterDeck = { artifact: { id: 'other-deck', version: 1 } };

  // This tab read the session at 9:00 and saves its deck last.
  test.each([
    ['gives way to a deck that was opened there after it was made', '10:00', laterDeck, '10:15', 'other-deck'],
    ['replaces a deck that was opened there before it was made', '10:00', laterDeck, '09:30', 'deck'],
    ['replaces a later deck when a click here opens it again', '08:00', laterDeck, '10:15', 'deck'],
    ['is selected when an older server dates a setting that was saved there', '10:00', {}, '10:15', 'deck'],
  ])('a deck %s', async (_, made, patch, changed, selected) => {
    const at = (time: string) => `2026-12-23T${time}:00Z`;

    saved.updatedAt = at('09:00');
    jest.mocked(createGenerationRunner).mockReturnValue(
      jest.fn().mockResolvedValue({ deck: { ...deck, createdAt: at(made) }, artifact: { id: deck.id, version: deck.version }, status })
    );
    open();
    await advance(2000);
    elsewhere(patch, at(changed));
    fireEvent.click(screen.getByText('Generate'));
    await advance(2000);
    expect(screen.getByTestId('style').textContent).toBe('chosen');
    expect(saved.payload.artifact?.id).toBe(selected);
    expect(screen.queryByText(/changed elsewhere/i)).toBeNull();
  });

  test('a mind map that was styled there stays selected', async () => {
    const map = { nodes: [], warnings: [] };
    const artifact = { id: 'map', version: 1, content: map, createdAt: '2026-12-23T10:00:00Z', mapStyle: saved.payload.mapStyle };
    let finish!: (result: unknown) => void;

    saved.updatedAt = '2026-12-23T09:00:00Z';
    jest.mocked(createGenerationRunner).mockReturnValue(jest.fn(() => new Promise((resolve) => (finish = resolve))) as never);
    render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={source} initialMode='mindmap' canWrite />);
    await advance(2000);
    elsewhere({ artifact: { id: 'map', version: 2 }, narrative: { id: 'map', version: 2 } }, '2026-12-23T10:15:00Z');
    await act(async () => finish({ map, artifact, status }));
    await advance(2000);
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(saved.payload.narrative).toEqual({ id: 'map', version: 2 });
  });

  test('a second refusal says what is not saved', async () => {
    jest.mocked(saveSession).mockRejectedValue(new PresentationAPIError('Changed elsewhere.', 'OPERATION_CONFLICT', 409));
    open();
    await advance(2000);
    fireEvent.click(screen.getByText('Allow web search'));
    await advance(2000);
    expect(saveSession).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/changed elsewhere/i)).toBeNull();
    expect(screen.getByText(/changes to settings won’t be saved/)).toBeTruthy();
  });

  test('a change of the previous workspace is dropped once another one is open', async () => {
    let answer!: (session: StoredSession) => void;
    const view = open();

    await advance(2000);
    elsewhere({});
    jest.mocked(getSession).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    fireEvent.click(screen.getByText('Allow web search'));
    await advance(2000);
    expect(getSession).toHaveBeenCalledTimes(1);
    jest.mocked(loadPresentation).mockResolvedValue({ status, session: { ...stored('first'), revision: 8 }, styles: [], warnings: [] } as never);
    view.rerender(<PresentationStudio workspaceId='next' userId='user' snapshot={{ ...source, pageId: 'next-page' }} canWrite />);
    await advance(2000);
    await act(async () => answer(saved));
    await advance(2000);
    expect(saveSession).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('Allow web search'));
    await advance(2000);
    expect(jest.mocked(saveSession).mock.calls[1].slice(0, 2)).toEqual([expect.objectContaining({ workspaceId: 'next' }), 8]);
  });
});

test('opening a saved deck displays its old style but saves only reusable options', async () => {
  const deckOptions: GenerationOptions = { ...options, instructions: 'Create four slides' };
  const deck: SavedDeck = {
    id: 'deck',
    version: 2,
    plan: { title: 'Deck', slides: [] },
    style: themeToStyle(themes[1]),
    sourceRevision: source.revision,
    createdAt: '',
    options: deckOptions,
  };
  const run = jest.fn().mockResolvedValue({ deck, artifact: { id: deck.id, version: deck.version }, status });

  jest.mocked(createGenerationRunner).mockReturnValue(run);
  jest
    .mocked(loadPresentation)
    .mockResolvedValue({ status, session: stored('first'), styles: [], warnings: [] } as never);
  open();
  await advance(2000);
  expect(screen.getByTestId('style').textContent).toBe('');
  fireEvent.click(screen.getByText('Generate'));
  await advance(2000);
  expect(run).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('style').textContent).toBe('chosen');
  expect(saveSession).toHaveBeenCalledTimes(1);
  expect(jest.mocked(saveSession).mock.calls[0][2]).toMatchObject({
    artifact: { id: deck.id, version: deck.version },
    options: { themeId: null, slideCount: null, slideCountMode: 'auto' },
  });
});

test.each([
  ['becomes the saved selection', true, true, 1],
  ['is only shown to a reader', true, false, 0],
  ['that was already selected is not saved again', false, true, 0],
])('a restored deck %s', async (_, unopened, canWrite, saves) => {
  const deck: SavedDeck = {
    id: 'finished-later', version: 3, plan: { title: 'Deck', slides: [] }, style: themeToStyle(themes[1]),
    sourceRevision: source.revision, createdAt: '', options,
  };

  jest.mocked(loadPresentation).mockResolvedValue({ status, session: stored('first'), styles: [], warnings: [], deck, unopened } as never);
  render(<PresentationStudio workspaceId='workspace' userId='user' snapshot={source} canWrite={canWrite} />);
  await advance(2000);
  expect(screen.getByTestId('style').textContent).toBe('chosen');
  expect(saveSession).toHaveBeenCalledTimes(saves);
  if (saves) expect(jest.mocked(saveSession).mock.calls[0][2]).toMatchObject({ artifact: { id: deck.id, version: 3 } });
});

test('automatic design clears a legacy palette before the next render', async () => {
  jest
    .mocked(loadPresentation)
    .mockResolvedValue({ status, session: stored('chosen'), styles: [], warnings: [] } as never);
  open();
  await advance(2000);
  fireEvent.click(screen.getByText('Switch design mode and theme'));
  await advance(2000);
  expect(saveSession).toHaveBeenCalledTimes(1);
  expect(jest.mocked(saveSession).mock.calls[0][2].options).toMatchObject({ design: 'auto', themeId: null });
});

test('opening and editing preferences preserves a saved deck, stale narrative and custom map style', async () => {
  const saved = stored('chosen');

  saved.payload.artifact = { id: 'saved-deck', version: 4 };
  saved.payload.narrative = { id: 'saved-map', version: 2 };
  saved.payload.mapStyle = { structure: 'top-down', branchLine: 'curved' };
  jest.mocked(loadPresentation).mockResolvedValue({
    status,
    session: saved,
    styles: [],
    warnings: [],
    mapArtifact: { id: 'saved-map', version: 2, sourceRevision: 'old-revision' },
  } as never);
  open();
  await advance(2000);
  expect(saveSession).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Allow web search'));
  await advance(2000);
  expect(saveSession).toHaveBeenCalledTimes(1);
  expect(jest.mocked(saveSession).mock.calls[0][2]).toEqual({
    ...saved.payload,
    options: { ...saved.payload.options, design: 'auto', themeId: null, slideCountMode: 'auto', slideCount: null, allowWebSearch: true },
  });
});

test('automatic design ignores a stale template reference without rewriting the session', async () => {
  const session = stored('chosen');

  session.payload.style = mockReviewedTemplate.serverStyle.reference;
  session.payload.options.design = 'auto';
  jest.mocked(loadPresentation).mockResolvedValue({ status, session, styles: [mockReviewedTemplate], warnings: [] } as never);
  open();
  await advance(1000);
  expect(screen.getByTestId('style').textContent).toBe('');
  expect(screen.getByTestId('saved-styles').textContent).toBe('saved-template');
  expect(saveSession).not.toHaveBeenCalled();
});
