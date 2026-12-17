import { render, screen } from '@testing-library/react';
import * as React from 'react';

import { WEB_RESULTS_EXPIRED_MESSAGE } from '../deck-evidence';
import SlidesWorkflow from '../SlidesWorkflow';

import type { SlidesWorkflowProps } from '../SlidesWorkflow';
import type { Slide } from '../types';

jest.mock('../ServerSlideCanvas', () => ({
  __esModule: true,
  default: () => null,
  ServerSlideSceneProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../SlideGenerationSetup', () => ({ __esModule: true, default: () => null }));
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
  SourceLinks: () => null,
}));

const OTHER_PAGE = 'This presentation was made from another page. Open it from that page to change its story plan.';
const CHANGED_IN_EDITOR = 'Source changed since generation. Your saved plan remains unchanged. Regenerate when ready.';
const CHANGED_IN_PREVIEW =
  'The page has changed since this presentation was saved. Regenerate to use its current content.';

const slide: Slide = {
  id: 'a',
  title: 'First',
  message: '',
  points: [],
  layout: 'summary',
  sourceIds: [],
  notes: '',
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

function show(props: Partial<SlidesWorkflowProps>) {
  const base = {
    snapshot: { pageId: 'page', title: 'Page', revision: 'revision', kind: 'document', blocks: [], properties: [], warnings: [] },
    options: { audience: '', slideCount: 3, instructions: '', includeProperties: false, allowWebSearch: false },
    styles: [style],
    style,
    plan: { title: 'Story', slides: [slide] },
    onPlan: () => undefined,
    onStage: () => undefined,
    stage: 'story',
    canEdit: true,
    hasOutlineChanges: true,
    sourceChanged: false,
    origin: 'Saved presentation',
  } as unknown as SlidesWorkflowProps;

  return render(<SlidesWorkflow {...base} {...props} />);
}

const notices = () => screen.queryAllByRole('note').map((note) => note.textContent);
const save = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save and regenerate' });

test('the story editor of an unchanged deck shows no notice and can save', () => {
  show({});
  expect(notices()).toEqual([]);
  expect(save().disabled).toBe(false);
});

test('a changed page keeps its own notice in the story editor', () => {
  show({ sourceChanged: true, canEdit: false });
  expect(notices()).toEqual([CHANGED_IN_EDITOR]);
  expect(save().disabled).toBe(true);
});

test('a deck made from another page is named in the story editor, which cannot save it', () => {
  // The other page's evidence never matches this page's, so the source also counts as changed.
  show({ sourceChanged: true, storyBlock: 'other-page' });
  expect(notices()).toEqual([OTHER_PAGE]);
  expect(save().disabled).toBe(true);
});

test('expired web results are explained in the story editor, which cannot save them', () => {
  show({ storyBlock: 'web-results-expired' });
  expect(notices()).toEqual([WEB_RESULTS_EXPIRED_MESSAGE]);
  expect(save().disabled).toBe(true);
});

test('while the page of a deck is looked up, a different source is not yet called a changed page', () => {
  show({ sourceChanged: true, storyBlock: 'pending' });
  expect(notices()).toEqual([]);
  expect(save().disabled).toBe(false);
});

test('the preview names another page instead of a changed one, and keeps the changed-page notice otherwise', () => {
  const other = show({ stage: 'preview', sourceChanged: true, storyBlock: 'other-page', canEdit: false });

  expect(notices()).toEqual([OTHER_PAGE]);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Edit story plan' }).disabled).toBe(true);
  other.unmount();
  const pending = show({ stage: 'preview', sourceChanged: true, storyBlock: 'pending' });

  expect(notices()).toEqual([]);
  pending.unmount();
  show({ stage: 'preview', sourceChanged: true, canEdit: false });
  expect(notices()).toEqual([CHANGED_IN_PREVIEW]);
});

test('a source conflict is headed as a changed document only for a deck that used no web search', () => {
  const outlineError = { code: 'SOURCE_REVISION_CONFLICT', message: 'Conflict', upgradeRequired: false };
  const deck = { id: 'deck', version: 1, plan: { title: 'Story', slides: [slide] }, style, sourceRevision: 'r', createdAt: '' };
  const withOptions = (allowWebSearch: boolean) =>
    ({ ...deck, options: { audience: '', slideCount: 3, instructions: '', includeProperties: false, allowWebSearch } });
  const plain = show({ outlineError, activeDeck: withOptions(false) });

  expect(screen.getByRole('alert').textContent).toContain('Document changed');
  plain.unmount();
  show({ outlineError, activeDeck: withOptions(true) });
  expect(screen.getByRole('alert').textContent).toContain('Couldn’t regenerate slides');
  expect(screen.getByRole('alert').textContent).not.toContain('Document changed');
});
