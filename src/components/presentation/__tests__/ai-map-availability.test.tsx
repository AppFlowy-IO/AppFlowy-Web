import './init-presentation-i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as React from 'react';

import { aiMapUnavailableReason } from '../ai-map-availability';
import { createGenerationRunner, editMap, loadPresentation, loadSourceSnapshot, openReusableGeneration, saveSession, serverOptions } from '../presentation-client';
import PresentationStudio from '../PresentationStudio';
import { serverOptions as savedOptions } from '../server-adapter';
import { useReusableGeneration } from '../useReusableGeneration';

import type { Artifact, PresentationStatus } from '../server-contract';
import type { MindMap, PageSnapshot } from '../types';

type ViewerProps = {
  map: MindMap;
  origin?: string;
  canGenerate: boolean;
  onGenerate: () => void;
  refreshMessage?: string;
  onRetryRefresh?: () => void;
  generationPaywall?: string;
  onUpgrade?: () => void;
  onStyleChange?: (style: { structure: 'left'; branchLine: 'curved' }) => Promise<void>;
  onClosePresentation?: () => void;
};
let mockViewerProps: ViewerProps | undefined;
const mockRunGeneration = jest.fn();
let mockReuse: ReturnType<typeof useReusableGeneration>;

jest.mock('../useReusableGeneration', () => ({ useReusableGeneration: () => mockReuse }));

jest.mock('../presentation-client', () => ({
  PresentationAPIError: class extends Error {},
  createGenerationRunner: jest.fn(),
  loadPresentation: jest.fn(),
  loadSourceSnapshot: jest.fn(),
  openReusableGeneration: jest.fn(),
  editMap: jest.fn(),
  saveSession: jest.fn(),
  serverOptions: jest.fn(() => ({})),
  uiOptions: jest.requireActual('../server-adapter').uiOptions,
  styleReference: jest.fn(),
  themeToStyle: (theme: unknown) => theme,
}));
jest.mock('../MindMapViewer', () => ({
  __esModule: true,
  default: (props: ViewerProps) => {
    mockViewerProps = props;
    const Paywall = jest.requireActual('../PresentationPaywall').default;

    return <div data-testid='server-map'>{props.map.nodes.map((node) => node.label).join(', ')}{props.generationPaywall && <Paywall message={props.generationPaywall} onUpgrade={props.onUpgrade} />}</div>;
  },
}));
jest.mock('../SlidesWorkflow', () => ({ __esModule: true, default: () => null }));
jest.mock('../StyleSettings', () => ({ __esModule: true, default: () => null }));
jest.mock('../DocumentPresenter', () => ({ __esModule: true, default: () => null, BlockContent: () => null }));
jest.mock('../DocumentContentProvider', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../DocumentOutline', () => ({
  DocumentOutlineContext: jest.requireActual<typeof import('react')>('react').createContext({}),
}));
jest.mock('../document-outline', () => ({ documentOutline: () => ({ headings: [] }) }));
jest.mock('../mindmap-references', () => ({ resolveMapReferences: () => new Map() }));
jest.mock('../source', () => ({ flattenBlocks: () => [], splitDocument: () => [] }));
jest.mock('../ui', () => ({
  Action: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
  Notice: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
jest.mock('@mui/material/Dialog', () => ({ __esModule: true, default: () => null }));

function source(): PageSnapshot {
  return {
    pageId: 'page-a',
    revision: 'revision-a',
    title: 'Test source',
    kind: 'document',
    blocks: [],
    properties: [],
    warnings: [],
    serverSource: { revision: 'revision-a', references: {} },
  } as unknown as PageSnapshot;
}

function map(id: string, label: string, origin: 'ai' | 'structural'): Artifact<MindMap> {
  return {
    id,
    version: 1,
    workspaceId: 'workspace-a',
    sourceRevision: 'revision-a',
    origin,
    options: savedOptions(),
    generationJobId: origin === 'ai' ? 'job-' + id : null,
    resultHash: id, createdAt: '2026-10-28T00:00:00Z',
    promptBundleVersion: null, compiledPromptChecksum: null, providerModel: null,
    mapStyle: { structure: 'right-facing', branchLine: 'rounded' },
    content: {
      schemaVersion: 1,
      warnings: [],
      nodes: [{ id: 'node', parentId: null, label, summary: '', sourceIds: ['page-a'] }],
    },
  };
}

function status(aiResponses: PresentationStatus['aiResponses']): PresentationStatus {
  return {
    plan: 'paid',
    remainingSlides: 100,
    maxSlides: 100,
    themes: [],
    usage: { freeSlides: 0, reservedSlides: 0, freeExports: 0, reservedExports: 0 },
    aiResponses,
  } as unknown as PresentationStatus;
}

const notReady = status({ metered: true, accountingReady: false });
const available = status({ metered: true, accountingReady: true, limit: 5, remaining: 2 });
const loaded = (value: PresentationStatus, saved?: Artifact<MindMap>) =>
  ({ status: value, session: null, decks: [], styles: [], map: saved?.content, mapArtifact: saved } as never);
const props = () => ({
  workspaceId: 'workspace-a',
  userId: 'user-a',
  snapshot: source(),
  initialMode: 'mindmap' as const,
  canWrite: true,
});

test('shared AI exhaustion offers Upgrade while the saved map remains readable', async () => {
  const onUpgrade = jest.fn();

  jest.mocked(loadPresentation).mockResolvedValue(loaded(status({ accountingReady: true, limit: 20, remaining: 0 }), map('saved', 'Saved content', 'ai')));
  render(<PresentationStudio {...props()} onUpgrade={onUpgrade} presentMindMap />);
  await screen.findByText(/Saved content/);
  fireEvent.click(await screen.findByRole('button', { name: 'Upgrade to Pro' }));
  expect(onUpgrade).toHaveBeenCalledTimes(1);
  expect(mockViewerProps?.canGenerate).toBe(false);
  expect(mockRunGeneration).not.toHaveBeenCalled();
  expect(screen.getByText(/Saved content/)).toBeTruthy();
});

test.each([
  [{ accountingReady: false, retryable: true }, false],
  [{ accountingReady: true, limit: null, remaining: null }, true],
  [{ unlimited: true, accountingReady: true, limit: 20, remaining: 0 }, true],
  [{ metered: false }, true],
])('AI availability %j does not offer an upgrade', async (ai, canGenerate) => {
  jest.mocked(loadPresentation).mockResolvedValue(loaded(status(ai), map('saved', 'Saved content', 'ai')));
  render(<PresentationStudio {...props()} onUpgrade={jest.fn()} presentMindMap />);
  await screen.findByText('Saved content');
  expect(mockViewerProps?.canGenerate).toBe(canGenerate);
  expect(screen.queryByRole('button', { name: 'Upgrade to Pro' })).toBeNull();
});

beforeEach(() => {
  jest.resetAllMocks();
  mockViewerProps = undefined;
  mockReuse = { job: undefined, checking: false, error: undefined, refresh: jest.fn() };
  jest.mocked(loadSourceSnapshot).mockResolvedValue(source());
  jest.mocked(serverOptions).mockReturnValue({} as never);
  const artifact = map('generated', 'AI generated map', 'ai');

  mockRunGeneration.mockResolvedValue({ map: artifact.content, artifact, status: available });
  jest.mocked(createGenerationRunner).mockReturnValue(mockRunGeneration);
  jest.mocked(saveSession).mockResolvedValue({ revision: 1 } as never);
});

describe('aiMapUnavailableReason', () => {
  test.each([
    ['unmetered servers', status({ metered: false }), true, undefined],
    ['a remaining allowance', status({ metered: true, accountingReady: true, limit: 5, remaining: 1 }), true, undefined],
    ['an unlimited plan', status({ metered: true, accountingReady: true, limit: null, remaining: null }), true, undefined],
    ['explicit unlimited overrides a stale counter', status({ unlimited: true, accountingReady: true, limit: 20, remaining: 0 }), true, undefined],
    ['readers', status({ metered: false }), false, 'edit access'],
    ['usage tracking that is not set up', notReady, true, 'administrator'],
    ['a temporary usage outage', status({ accountingReady: false, retryable: true }), true, 'Try again shortly'],
    ['a used allowance', status({ metered: true, accountingReady: true, limit: 5, remaining: 0 }), true, 'no AI responses left'],
  ])('%s', (_case, value, canWrite, text) => {
    const reason = aiMapUnavailableReason(value, canWrite);

    if (text === undefined) expect(reason).toBeUndefined();
    else expect(reason).toContain(text);
  });
});

test('the mind map tab says why AI generation is unavailable', async () => {
  jest.mocked(loadPresentation).mockResolvedValue(loaded(notReady));
  render(<PresentationStudio {...props()} />);

  expect((await screen.findAllByText(/AI usage tracking is set up on this server/)).length).toBeGreaterThan(0);
  expect(screen.queryByTestId('server-map')).toBeNull();
  expect(screen.queryByRole('button', { name: /page structure/i })).toBeNull();
  expect(mockRunGeneration).not.toHaveBeenCalled();
});

test('the mind map tab automatically generates with AI when no saved result exists', async () => {
  jest.mocked(loadPresentation).mockResolvedValue(loaded(available));
  render(<PresentationStudio {...props()} />);

  await screen.findByTestId('server-map');
  expect(mockViewerProps?.origin).toBe('ai');
  expect(mockRunGeneration).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/You can still view saved maps/)).toBeNull();
  expect(screen.queryByRole('button', { name: /page structure/i })).toBeNull();
});

describe('Present AI mind map', () => {
  const present = () => ({ ...props(), presentMindMap: true });

  test('generates and presents an AI map by default when no AI map is saved', async () => {
    const onClose = jest.fn();

    jest.mocked(loadPresentation).mockResolvedValue(loaded(available));
    render(<PresentationStudio {...present()} onClose={onClose} />);
    expect((await screen.findByTestId('server-map')).textContent).toBe('AI generated map');
    expect(screen.queryByRole('navigation', { name: 'Page presentation tools' })).toBeNull();
    expect(mockViewerProps?.origin).toBe('ai');
    expect(mockRunGeneration).toHaveBeenCalledTimes(1);
    act(() => mockViewerProps?.onClosePresentation?.());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('presents a saved AI map full screen', async () => {
    jest.mocked(loadPresentation).mockResolvedValue(loaded(available, map('saved', 'Saved AI map', 'ai')));
    render(<PresentationStudio {...present()} />);

    expect((await screen.findByTestId('server-map')).textContent).toBe('Saved AI map');
    expect(mockViewerProps?.origin).toBe('ai');
    expect(mockViewerProps?.onClosePresentation).toBeDefined();
  });

  test('a failed update leaves the saved map open and submits again only on Retry', async () => {
    const saved = { ...map('saved', 'June launch', 'ai'), sourceRevision: 'earlier' };

    jest.mocked(loadPresentation).mockResolvedValue(loaded(available, saved));
    mockRunGeneration.mockRejectedValueOnce(new Error('AI provider unavailable'));
    const view = render(<PresentationStudio {...present()} />);

    await waitFor(() => expect(mockViewerProps?.onRetryRefresh).toBeDefined());
    expect(screen.getByTestId('server-map').textContent).toBe('June launch');
    expect(mockViewerProps?.refreshMessage).toContain('Showing the saved version');
    view.rerender(<PresentationStudio {...present()} />);
    await act(async () => undefined);
    expect(mockRunGeneration).toHaveBeenCalledTimes(1);
    act(() => mockViewerProps?.onRetryRefresh?.());
    await screen.findByText('AI generated map');
    expect(mockRunGeneration).toHaveBeenCalledTimes(2);
    expect(mockViewerProps?.refreshMessage).toBeUndefined();
  });

  test.each([
    [false, available],
    [true, status({ accountingReady: true, limit: 5, remaining: 0 })],
  ])('a changed map stays readable when generation is unavailable (canWrite=%s)', async (canWrite, allowance) => {
    const saved = { ...map('saved', 'June launch', 'ai'), sourceRevision: 'earlier' };

    jest.mocked(loadPresentation).mockResolvedValue(loaded(allowance, saved));
    render(<PresentationStudio {...present()} canWrite={canWrite} />);
    await screen.findByText('June launch');
    expect(mockViewerProps?.refreshMessage).toContain('Showing the saved mind map');
    expect(mockViewerProps?.onRetryRefresh).toBeUndefined();
    expect(mockRunGeneration).not.toHaveBeenCalled();
  });

  test('an older server reporting the same evidence under the saved map settings starts no job', async () => {
    const options = savedOptions({ includeProperties: false });
    const saved = { ...map('saved', 'Row body', 'ai'), sourceRevision: 'body-only', options };

    jest.mocked(loadPresentation).mockResolvedValue(loaded(available, saved));
    jest.mocked(loadSourceSnapshot).mockResolvedValue({ ...source(), revision: 'body-only' });
    render(<PresentationStudio {...present()} />);
    await waitFor(() => expect(loadSourceSnapshot).toHaveBeenCalledWith(
      'workspace-a', 'page-a', expect.objectContaining({ includeProperties: false, allowWebSearch: false }),
      expect.any(AbortSignal), expect.anything()
    ));
    expect(screen.getByTestId('server-map').textContent).toBe('Row body');
    expect(mockRunGeneration).not.toHaveBeenCalled();
    expect(mockViewerProps?.refreshMessage).toBeUndefined();
  });

  test('a late update from the previous page never blocks, replaces or selects the new page’s map', async () => {
    const saved = { ...map('saved-a', 'Old A', 'ai'), sourceRevision: 'before-edit' };
    const freshA = map('fresh-a', 'New A', 'ai');
    const freshB = map('fresh-b', 'Page B', 'ai');
    let finishA!: (result: unknown) => void;

    jest.mocked(loadPresentation).mockResolvedValueOnce(loaded(available, saved)).mockResolvedValueOnce(loaded(available));
    jest.mocked(loadSourceSnapshot).mockImplementation(async (_workspace, pageId) => ({ ...source(), pageId }));
    mockRunGeneration.mockReturnValueOnce(new Promise((resolve) => { finishA = resolve; }))
      .mockResolvedValueOnce({ map: freshB.content, artifact: freshB, status: available });
    const view = render(<PresentationStudio {...present()} />);

    await waitFor(() => expect(mockRunGeneration).toHaveBeenCalledTimes(1));
    const firstSignal = mockRunGeneration.mock.calls[0][1] as AbortSignal;

    view.rerender(<PresentationStudio {...present()} snapshot={{ ...source(), pageId: 'page-b' }} />);
    await screen.findByText('Page B');
    expect(firstSignal.aborted).toBe(true);
    await act(async () => finishA({ map: freshA.content, artifact: freshA, status: available }));
    expect(screen.getByTestId('server-map').textContent).toBe('Page B');
    expect(mockRunGeneration).toHaveBeenCalledTimes(2);
    expect(saveSession).toHaveBeenCalledTimes(1);
    expect(saveSession).toHaveBeenCalledWith(expect.objectContaining({ pageId: 'page-b' }), expect.any(Number),
      expect.objectContaining({ narrative: { id: 'fresh-b', version: 1 } }));
  });

  test('revoking edit access while the changed source is being read starts no AI job', async () => {
    const saved = { ...map('saved-a', 'Saved A', 'ai'), sourceRevision: 'before-edit' };
    let finishSource!: (result: PageSnapshot) => void;
    const input = present();

    jest.mocked(loadPresentation).mockResolvedValue(loaded(available, saved));
    jest.mocked(loadSourceSnapshot).mockReturnValue(new Promise((resolve) => { finishSource = resolve; }));
    const view = render(<PresentationStudio {...input} />);

    await waitFor(() => expect(loadSourceSnapshot).toHaveBeenCalledTimes(1));
    view.rerender(<PresentationStudio {...input} canWrite={false} />);
    await act(async () => finishSource(source()));
    expect(screen.getByTestId('server-map').textContent).toBe('Saved A');
    expect(mockRunGeneration).not.toHaveBeenCalled();
    expect(saveSession).not.toHaveBeenCalled();
  });

  test('keeps one loading surface through saved lookup and AI generation', async () => {
    let finishLoad!: (value: never) => void;
    let finishGeneration!: (value: unknown) => void;
    let reportJob!: (job: { state: string }) => void;

    jest.mocked(loadPresentation).mockReturnValue(new Promise((resolve) => (finishLoad = resolve)));
    mockRunGeneration.mockImplementation((_input, _signal, onJob) => {
      reportJob = onJob;
      return new Promise((resolve) => (finishGeneration = resolve));
    });
    render(<PresentationStudio {...present()} />);
    expect(screen.getByText('Loading mind map…')).toBeTruthy();
    await act(async () => finishLoad(loaded(available)));
    expect(screen.getByText('Loading mind map…')).toBeTruthy();
    expect(screen.queryByText(/Preparing your presentation/)).toBeNull();
    act(() => reportJob({ state: 'running' }));
    expect(screen.getByText('Generating AI mind map…')).toBeTruthy();
    expect(screen.queryByText(/Presentation running/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back to page' })).toBeTruthy();
    const artifact = map('generated', 'AI generated map', 'ai');

    await act(async () => finishGeneration({ map: artifact.content, artifact, status: available }));
    expect((await screen.findByTestId('server-map')).textContent).toBe('AI generated map');
    expect(screen.queryByText('Loading mind map…')).toBeNull();
    expect(mockRunGeneration).toHaveBeenCalledTimes(1);
  });

  test('canceling during admission leaves Retry available and never silently restarts generation', async () => {
    jest.mocked(loadPresentation).mockResolvedValue(loaded(available));
    mockRunGeneration.mockImplementationOnce((_input, signal: AbortSignal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Canceled', 'AbortError')));
    }));
    render(<PresentationStudio {...present()} />);
    await waitFor(() => expect(mockRunGeneration).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const retry = await screen.findByRole('button', { name: 'Retry AI mind map' });

    expect(mockRunGeneration.mock.calls[0][1].reason.name).toBe('AbortError');
    expect(mockRunGeneration).toHaveBeenCalledTimes(1);
    fireEvent.click(retry);
    await screen.findByText('AI generated map');
    expect(mockRunGeneration).toHaveBeenCalledTimes(2);
  });

  test('tells readers without a saved map why no map can be shown', async () => {
    jest.mocked(loadPresentation).mockResolvedValue(loaded(notReady));
    render(<PresentationStudio {...present()} canWrite={false} />);

    const message = await screen.findByText(/You need edit access to this page/);

    expect(message.closest('main')).not.toBeNull();
    expect(screen.getByText('Back to page')).toBeTruthy();
    expect(mockRunGeneration).not.toHaveBeenCalled();
  });
});

test('a saved structural map does not replace default AI generation', async () => {
  jest.mocked(loadPresentation).mockResolvedValue(loaded(available, map('structure', 'Old page structure', 'structural')));
  render(<PresentationStudio {...props()} presentMindMap />);
  expect((await screen.findByTestId('server-map')).textContent).toBe('AI generated map');
  expect(mockRunGeneration).toHaveBeenCalledTimes(1);
});

test('a failed automatic generation waits for an explicit retry', async () => {
  jest.mocked(loadPresentation).mockResolvedValue(loaded(available));
  mockRunGeneration.mockRejectedValueOnce(new Error('The AI provider is unavailable'));
  const view = render(<PresentationStudio {...props()} presentMindMap />);

  await screen.findByRole('button', { name: 'Retry AI mind map' });
  view.rerender(<PresentationStudio {...props()} presentMindMap />);
  await act(async () => undefined);
  expect(mockRunGeneration).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Retry AI mind map' }));
  expect((await screen.findByTestId('server-map')).textContent).toBe('AI generated map');
  expect(mockRunGeneration).toHaveBeenCalledTimes(2);
});

test('read-only reuse still opens an existing AI result when the generation allowance is exhausted', async () => {
  const exhausted = status({ metered: true, accountingReady: true, limit: 5, remaining: 0 });
  const artifact = map('reused', 'Previously generated map', 'ai');

  mockReuse.job = { id: 'old-job' } as never;
  jest.mocked(loadPresentation).mockResolvedValue(loaded(exhausted));
  jest.mocked(openReusableGeneration).mockResolvedValue({ map: artifact.content, artifact, status: exhausted } as never);
  render(<PresentationStudio {...props()} presentMindMap />);
  expect((await screen.findByTestId('server-map')).textContent).toBe('Previously generated map');
  expect(openReusableGeneration).toHaveBeenCalledTimes(1);
  expect(mockRunGeneration).not.toHaveBeenCalled();
});

test('rerenders and a refreshed source revision do not submit a second automatic generation', async () => {
  jest.mocked(loadPresentation).mockResolvedValue(loaded(available));
  jest.mocked(loadSourceSnapshot).mockResolvedValue({ ...source(), revision: 'resolved-revision' });
  const view = render(<PresentationStudio {...props()} presentMindMap />);

  await screen.findByTestId('server-map');
  view.rerender(<PresentationStudio {...props()} presentMindMap />);
  await waitFor(() => expect(mockRunGeneration).toHaveBeenCalledTimes(1));
});

test.each(['generate', 'reuse'] as const)('%s completion preserves a later Source selection', async (request) => {
  let finish!: (result: never) => void;
  const pending = new Promise<never>((resolve) => { finish = resolve; });
  const artifact = map('generated', 'AI generated map', 'ai');

  jest.mocked(loadPresentation).mockResolvedValue(loaded(available));
  if (request === 'reuse') {
    mockReuse.job = { id: 'old-job' } as never;
    jest.mocked(openReusableGeneration).mockReturnValue(pending);
  } else mockRunGeneration.mockReturnValue(pending);
  render(<PresentationStudio {...props()} />);
  await waitFor(() => expect(request === 'reuse' ? openReusableGeneration : mockRunGeneration).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('button', { name: 'Source' }));
  await act(async () => finish({ map: artifact.content, artifact, status: available } as never));

  expect(screen.getByRole('button', { name: 'Source' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByTestId('server-map')).toBeNull();
  expect(saveSession).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Mind map' }));
  expect(screen.getByTestId('server-map').textContent).toBe('AI generated map');
  expect(request === 'reuse' ? openReusableGeneration : mockRunGeneration).toHaveBeenCalledTimes(1);
});

test('readers can view a saved AI map without generating or editing it', async () => {
  jest.mocked(loadPresentation).mockResolvedValue(loaded(available, map('saved', 'Saved AI map', 'ai')));
  render(<PresentationStudio {...props()} canWrite={false} />);
  expect((await screen.findByTestId('server-map')).textContent).toBe('Saved AI map');
  expect(mockViewerProps?.onStyleChange).toBeUndefined();
  expect(mockRunGeneration).not.toHaveBeenCalled();
});

test.each([false, true])('a legacy map cannot be opened when AI is unavailable (editor=%s)', async (canWrite) => {
  jest.mocked(loadPresentation).mockResolvedValue(loaded(notReady, map('legacy', 'Old map', 'structural')));
  render(<PresentationStudio {...props()} canWrite={canWrite} presentMindMap />);
  await screen.findByText(canWrite ? /AI usage tracking/ : /You need edit access/);
  expect(screen.queryByRole('button', { name: /page structure/i })).toBeNull();
  expect(screen.queryByTestId('server-map')).toBeNull();
  expect(mockRunGeneration).not.toHaveBeenCalled();
  expect(saveSession).not.toHaveBeenCalled();
});

describe('saved AI map styles', () => {
  const style = { structure: 'left', branchLine: 'curved' } as const;

  test('a style change keeps the viewer and saves the original text while a new AI result gets a fresh viewer', async () => {
    const saved = map('saved', 'Saved map', 'ai');
    const written = 'Figures are examples (see page:page-a:block:gone:rev:earlier).';

    saved.content.warnings = [written];
    jest.mocked(loadPresentation).mockResolvedValue(loaded(available, saved));
    jest.mocked(editMap).mockResolvedValue({ ...saved, version: 2, origin: 'manual' });
    render(<PresentationStudio {...props()} />);
    const viewer = await screen.findByTestId('server-map');

    expect(mockViewerProps!.map.warnings).toEqual(['Figures are examples (see [source unavailable]).']);
    await act(async () => mockViewerProps!.onStyleChange!(style));
    expect(jest.mocked(editMap).mock.calls[0][1].map.warnings).toEqual([written]);
    expect(screen.getByTestId('server-map')).toBe(viewer);

    act(() => mockViewerProps!.onGenerate());
    await screen.findByText('AI generated map');
    expect(screen.getByTestId('server-map')).not.toBe(viewer);
    expect(mockRunGeneration).toHaveBeenCalledTimes(1);
  });

  test.each(['revision', 'permission'])('a late style save cannot select a map after a change in %s', async (change) => {
    let finish!: (value: Artifact<MindMap>) => void;
    const saved = map('saved', 'Saved map', 'ai');
    const input = props();

    jest.mocked(loadPresentation).mockResolvedValue(loaded(notReady, saved));
    jest.mocked(editMap).mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const view = render(<PresentationStudio {...input} />);

    await screen.findByTestId('server-map');
    const saving = mockViewerProps!.onStyleChange!(style);
    const next = change === 'revision' ? { snapshot: { ...source(), revision: 'edited' } } : { canWrite: false };

    view.rerender(<PresentationStudio {...input} {...next} />);
    await act(async () => {
      finish(map('saved', 'Late save', 'ai'));
      await expect(saving).rejects.toThrow('The source or your access changed');
    });
    expect(screen.getByTestId('server-map').textContent).toBe('Saved map');
    expect(saveSession).not.toHaveBeenCalled();
  });
});
