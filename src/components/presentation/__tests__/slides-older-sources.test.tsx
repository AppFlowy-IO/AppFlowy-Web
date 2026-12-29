import './init-presentation-i18n';
import { fireEvent, render, screen } from '@testing-library/react';
import * as React from 'react';

import { sourceToSnapshot } from '../server-adapter';
import SlidesWorkflow from '../SlidesWorkflow';

import { cellId } from './fixtures/database-source';
import { blockCitation, editedPageSource, mediaCitation } from './fixtures/edited-page-source';

import type { SlideSourceReference } from '../slide-sources';
import type { SlidesWorkflowProps } from '../SlidesWorkflow';
import type { PageSnapshot, Slide } from '../types';

jest.mock('../ServerSlideCanvas', () => ({
  __esModule: true,
  default: () => null,
  ServerSlideSceneProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../SlideGenerationSetup', () => ({ __esModule: true, default: () => null }));
jest.mock('../PresentationFeedback', () => ({ __esModule: true, default: () => null }));
jest.mock('../FullscreenControl', () => ({ __esModule: true, default: () => null }));
jest.mock('../presentation-client', () => ({ PresentationAPIError: class extends Error {} }));
jest.mock('../PresentationSettingsDropdown', () => ({ __esModule: true, default: () => null }));
jest.mock('@mui/material/Dialog', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipContent: () => null,
}));
jest.mock('../ui', () => ({
  Action: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
  Notice: ({ children }: { children: React.ReactNode }) => <div role='note'>{children}</div>,
  // What each chip of the slide says on hover.
  SourceLinks: ({ ids, references }: { ids: string[]; references: ReadonlyMap<string, SlideSourceReference> }) => (
    <ul aria-label='Sources'>
      {ids.map((id) => {
        const reference = references.get(id);

        return <li key={id}>{[reference?.number, reference?.documentTitle, reference?.section, reference?.excerpt].join(' | ')}</li>;
      })}
    </ul>
  ),
}));

const removed = blockCitation('removed', 'earlier');
const slide: Slide = {
  id: 'a', title: 'First', message: '', points: [], layout: 'summary', notes: '', warnings: [],
  // The body block twice, by the earlier revision and by the current one: one source.
  sourceIds: [cellId, blockCitation('body', 'earlier'), mediaCitation, removed, blockCitation('body')],
};
const style = {
  id: 'theme', name: 'Theme', description: '', color: '#000000', background: '#ffffff', font: 'Arial', footer: '', guidelines: '',
};

function workflow(sourceSnapshot: PageSnapshot, props: Partial<SlidesWorkflowProps>) {
  const base = {
    scope: { workspaceId: 'workspace', pageId: 'page' },
    snapshot: sourceSnapshot,
    sourceSnapshot,
    options: { audience: '', slideCount: 3, instructions: '', includeProperties: false, allowWebSearch: false },
    styles: [style],
    style,
    plan: { title: 'Story', slides: [slide] },
    onStage: () => undefined,
    stage: 'preview',
    canRegenerate: false,
    sourceChanged: true,
    origin: 'Saved presentation',
  } as unknown as SlidesWorkflowProps;

  return <SlidesWorkflow {...base} {...props} />;
}

function preview(sourceSnapshot: PageSnapshot, props: Partial<SlidesWorkflowProps> = {}) {
  render(workflow(sourceSnapshot, props));
  return screen.getAllByRole('listitem').map((item) => item.textContent);
}

test('a deck made before the page was edited describes its sources by what the page has for them now', () => {
  expect(preview(sourceToSnapshot(editedPageSource))).toEqual([
    '1 | LLM Experiments | v4 Hard examples › Passing answers | 88',
    '2 | Lab | Iteration process | Each change is measured before the next one starts.',
    '3 | Lab | Iteration process | Image',
    '4 | Source unavailable |  | This location is not available in the saved document snapshot.',
    // The same block as source 2, cited by the current revision.
    '2 | Lab | Iteration process | Each change is measured before the next one starts.',
  ]);
});

test('a deck shown without a page read has nothing to describe its sources with', () => {
  const unread: PageSnapshot = { pageId: 'page', title: 'Lab', revision: '', kind: 'document', blocks: [], properties: [], warnings: [] };

  expect(preview(unread, { sourceChanged: false })).toEqual(
    [1, 2, 3, 4, 5].map((number) => `${number} | Source unavailable |  | This location is not available in the saved document snapshot.`)
  );
});

test('a slide warning names what it cites where the model wrote citation IDs into it', () => {
  const warned = { ...slide, warnings: [`Demo figures (see ${blockCitation('body', 'earlier')} and ${removed}).`] };

  preview(sourceToSnapshot(editedPageSource), { plan: { title: 'Story', slides: [warned] } });
  expect(screen.getAllByRole('note').map((note) => note.textContent)).toContain(
    'Demo figures (see “Iteration process” and [source unavailable]).'
  );
  expect(document.body.textContent).not.toContain(':rev:');
});

test.each([1, 2])('source omissions are visible outside notes only for the selected version (%i)', (version) => {
  const warning = 'Some source images are missing from the slides.';
  const scene = { workspaceId: 'workspace', id: 'deck', version, value: { slides: [], sourceWarnings: [warning] } };
  const activeDeck = { id: 'deck', version: 1, scene } as unknown as SlidesWorkflowProps['activeDeck'];

  preview(sourceToSnapshot(editedPageSource), { activeDeck, sourceChanged: false });
  if (version === 1) {
    expect(screen.getByText(warning).closest('details')).toBeNull();
  } else {
    expect(screen.queryByText(warning)).toBeNull();
  }
});

const imageWarning = 'Some source images are missing from the slides. Regenerate and specify which images to show.';
const viewWarning = 'At least one database view has no cells cited in this deck. Regenerate and specify which rows or columns to include.';

function warnedDeck(sourceWarnings: string[], version = 1) {
  const scene = { workspaceId: 'workspace', id: 'deck', version, value: { slides: [], sourceWarnings } };

  return { id: 'deck', version, scene } as unknown as SlidesWorkflowProps['activeDeck'];
}

test('the preview combines the page and image warnings with one action for editors', () => {
  preview(sourceToSnapshot(editedPageSource), { activeDeck: warnedDeck([imageWarning]), canRegenerate: true });
  expect(screen.getByRole('status').textContent).toBe(
    'This presentation uses an earlier version of the page and omits some images. ' +
    'Regenerate to use the latest content and specify which images to include.'
  );
  expect(screen.getByRole('button', { name: 'Dismiss presentation warning' })).toBeTruthy();
});

test('readers see every reason once without instructions for a disabled action', () => {
  const detail = 'One source could not be read.';

  preview(sourceToSnapshot(editedPageSource), { activeDeck: warnedDeck([imageWarning, viewWarning, detail, detail]) });
  const message = screen.getByRole('status').textContent!;

  expect(message).toContain('earlier version');
  expect(message).toContain('omits some images');
  expect(message).toContain('database view');
  expect(message.split(detail)).toHaveLength(2);
  expect(message).not.toMatch(/regenerate/i);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Regenerate' }).disabled).toBe(true);
});

test('a pending page check and an unrelated page never imply that this page changed', () => {
  const source = sourceToSnapshot(editedPageSource);
  const activeDeck = warnedDeck([imageWarning]);
  const { rerender } = render(workflow(source, { activeDeck, sourceStatus: 'pending' }));

  expect(screen.getByRole('status').textContent).toBe('Some source images were left out of the slides.');
  rerender(workflow(source, { activeDeck, sourceStatus: 'other-page' }));
  expect(screen.getByRole('status').textContent).toBe(
    'This presentation was made from another page. Some source images were left out of the slides.'
  );
});

test('dismissal lasts for the same warning and version, and new information is shown', () => {
  const source = sourceToSnapshot(editedPageSource);
  const view = (sourceChanged: boolean, version: number) =>
    workflow(source, { sourceChanged, activeDeck: warnedDeck([imageWarning], version) });
  const { rerender } = render(view(false, 1));
  const dismiss = () => fireEvent.click(screen.getByRole('button', { name: 'Dismiss presentation warning' }));

  dismiss();
  rerender(view(false, 1));
  expect(screen.queryByRole('status')).toBeNull();
  rerender(view(true, 1));
  expect(screen.getByRole('status').textContent).toContain('earlier version');
  dismiss();
  rerender(view(true, 2));
  expect(screen.getByRole('status').textContent).toContain('earlier version');
});

test('saved evidence wins over newer live wording and is available for a deleted block', () => {
  const saved = { documentTitle: 'Original finance review', section: 'Budget', excerpt: 'Annual spend was $42M.' };
  const citations = { [removed]: saved, [cellId]: { ...saved, excerpt: 'Original figure 87' } };
  const activeDeck = { id: 'deck', version: 1, scene: { workspaceId: 'workspace', id: 'deck', version: 1, value: { citations, slides: [{ id: slide.id, elements: [], notes: '', warnings: ['Layout adjusted'] }] } } } as unknown as SlidesWorkflowProps['activeDeck'];
  const warned = { ...slide, warnings: ['Original numbers from ' + removed + '.'] };
  const items = preview(sourceToSnapshot(editedPageSource), { activeDeck, plan: { title: 'Story', slides: [warned] } });

  expect(items[0]).toContain('Original figure 87');
  expect(items[3]).toContain('Annual spend was $42M.');
  expect(screen.getByText('Original numbers from “Budget”.')).toBeTruthy();
  expect(items[1]).toContain('Source unavailable');
  expect(screen.getByText('Layout adjusted')).toBeTruthy();
});

test.each([{ loadingSources: true }, { onRetrySources: jest.fn() }])(
  'saved measurements stay distinct while current navigation is unavailable (%p)', (state) => {
    const paragraph = blockCitation('body', 'earlier');
    const actual = paragraph + ':figure:10-2';
    const target = paragraph + ':figure:32-2';
    const saved = { documentTitle: 'Delivery', section: 'Schedule', excerpt: 'Delivery status' };
    const citations = {
      [paragraph]: saved, [actual]: { ...saved, excerpt: 'Actual 83%' }, [target]: { ...saved, excerpt: 'Target 95%' },
    };
    const activeDeck = { id: 'deck', version: 1, scene: { workspaceId: 'workspace', id: 'deck', version: 1, value: { citations, slides: [] } } } as unknown as SlidesWorkflowProps['activeDeck'];
    const body = { ...slide, sourceIds: [paragraph, actual, target] };
    const items = preview(sourceToSnapshot(editedPageSource), {
      ...state, activeDeck, plan: { title: 'Delivery', slides: [body] },
    });

    expect(items).toEqual([
      '1 | Delivery | Schedule | Delivery status',
      '2 | Delivery | Schedule | Actual 83%',
      '3 | Delivery | Schedule | Target 95%',
    ]);
  }
);

test('a saved line range retains its badge when the current code block is shorter', () => {
  const block = blockCitation('script', 'earlier');
  const lines = block + ':lines:1-9';
  const code = { documentTitle: 'Lab', section: 'Script', excerpt: 'Original script' };
  const citations = { [block]: code, [lines]: { ...code, excerpt: 'Original lines' } };
  const activeDeck = { id: 'deck', version: 1, scene: { workspaceId: 'workspace', id: 'deck', version: 1, value: { citations, slides: [] } } } as unknown as SlidesWorkflowProps['activeDeck'];

  expect(preview(sourceToSnapshot(editedPageSource), {
    activeDeck, plan: { title: 'Code', slides: [{ ...slide, sourceIds: [block, lines] }] },
  })).toEqual(['1 | Lab | Script | Original script', '2 | Lab | Script | Original lines']);
});

test('a saved excerpt is visible even when the first alias has no saved evidence', () => {
  const citations = { [blockCitation('body')]: { documentTitle: 'Report', excerpt: 'Original body' } };
  const scene = { workspaceId: 'workspace', id: 'deck', version: 1, value: { citations, slides: [] } };
  const activeDeck = { id: 'deck', version: 1, scene } as unknown as SlidesWorkflowProps['activeDeck'];
  const items = preview(sourceToSnapshot(editedPageSource), { activeDeck });

  expect(items[1]).toContain('Original body');
  expect(items[1]).toBe(items[4]);
});

test.each([['other', 'deck', 1], ['workspace', 'other', 1], ['workspace', 'deck', 2]])(
  'a mismatched scene cannot supply citations or warnings (%s, %s, %s)', (workspaceId, id, version) => {
    const citations = { [cellId]: { documentTitle: 'Wrong deck', excerpt: 'Old cell' } };
    const scene = { workspaceId, id, version, value: { citations, slides: [{ id: slide.id, warnings: ['Stale warning'] }] } };
    const activeDeck = { id: 'deck', version: 1, scene } as unknown as SlidesWorkflowProps['activeDeck'];
    const items = preview(sourceToSnapshot(editedPageSource), { activeDeck });

    expect(items[0]).not.toContain('Old cell');
    expect(screen.queryByText('Stale warning')).toBeNull();
  }
);
