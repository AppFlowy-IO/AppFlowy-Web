import './init-presentation-i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import * as React from 'react';

import { assessPresentation } from '../presentation-client';
import { findReusableResult } from '../server-client';
import SlideGenerationSetup from '../SlideGenerationSetup';
import { useReusableGeneration } from '../useReusableGeneration';

import type { SlidesWorkflowProps } from '../SlidesWorkflow';

jest.mock('../presentation-client', () => ({
  assessPresentation: jest.fn(),
  importPresentationTemplate: jest.fn(),
  reviewPresentationTemplate: jest.fn(),
}));
jest.mock('../server-client', () => ({ findReusableResult: jest.fn() }));
jest.mock('../PresentationSettingsDropdown', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipContent: () => null,
}));
jest.mock('../ui', () => ({
  Action: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
  Notice: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const clear = { assessment: { recommendedSlideCount: 6, condition: 'clear' } } as never;

function setupProps(): SlidesWorkflowProps {
  const style = { id: 'server-theme', name: 'Server theme', font: 'Arial', color: '#000000', background: '#ffffff' };

  return {
    snapshot: {
      pageId: 'page',
      revision: 'revision',
      title: 'Source',
      kind: 'document',
      blocks: [],
      properties: [],
      serverSource: {},
    },
    options: {
      designMode: 'auto',
      audience: '',
      instructions: '',
      includeProperties: false,
      allowWebSearch: false,
    },
    style,
    styles: [style],
    onOptions: jest.fn(),
    onStyle: jest.fn(),
    onGenerate: jest.fn(),
    canGenerate: true,
    remainingSlides: 100,
    onStage: jest.fn(),
  } as unknown as SlidesWorkflowProps;
}

const generateButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Generate presentation' });

test('opening settings and changing options do not analyze sources before Generate is clicked', async () => {
  jest.useFakeTimers();
  try {
    const base = setupProps();

    jest.mocked(assessPresentation).mockReset().mockResolvedValue(clear);
    const Setup = () => {
      const [options, onOptions] = React.useState(base.options);

      return <SlideGenerationSetup props={{ ...base, options, onOptions }} scope={{ workspaceId: 'workspace', pageId: 'page' }} />;
    };

    render(<Setup />);
    await act(async () => { await jest.advanceTimersByTimeAsync(1000); });
    expect(assessPresentation).not.toHaveBeenCalled();
    expect(screen.queryByText('Analyzing your sources…')).toBeNull();
    expect(generateButton().disabled).toBe(false);

    fireEvent.click(screen.getByRole('switch', { name: 'Allow web search' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Additional instructions' }), { target: { value: 'Use 4 slides' } });
    await act(async () => { await jest.advanceTimersByTimeAsync(1000); });
    expect(assessPresentation).not.toHaveBeenCalled();

    fireEvent.click(generateButton());
    await act(async () => { await Promise.resolve(); });
    expect(assessPresentation).toHaveBeenCalledTimes(1);
    expect(assessPresentation).toHaveBeenCalledWith(expect.objectContaining({
      options: expect.objectContaining({ allowWebSearch: true, instructions: 'Use 4 slides' }),
    }), expect.any(AbortSignal));
    expect(base.onGenerate).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test('older instructions stay editable and generation resumes once they fit', () => {
  const base = setupProps();
  const saved = 'a'.repeat(1002);
  const Setup = () => {
    const [options, onOptions] = React.useState({ ...base.options, instructions: saved });

    return <SlideGenerationSetup props={{ ...base, options, onOptions }} />;
  };

  render(<Setup />);
  const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Additional instructions' });

  expect(field.value).toBe(saved);
  expect(screen.getByRole('alert').textContent).toContain('1,000 characters');
  expect(generateButton().disabled).toBe(true);
  fireEvent.change(field, { target: { value: saved.slice(1) } });
  expect(field.value).toBe(saved.slice(1));
  expect(generateButton().disabled).toBe(true);
  fireEvent.change(field, { target: { value: saved.slice(2) } });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(generateButton().disabled).toBe(false);
});

test('web search requires an explicit toggle and preserves the other generation settings', () => {
  const props = setupProps();
  const view = render(<SlideGenerationSetup props={props} scope={{ workspaceId: 'workspace', pageId: 'page' }} />);
  const toggle = screen.getByRole('switch', { name: 'Allow web search' });

  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(screen.getByText('Search the web using page titles and headings. External sources include links.')).toBeTruthy();
  fireEvent.click(toggle);
  expect(props.onOptions).toHaveBeenLastCalledWith({ ...props.options, allowWebSearch: true });
  view.rerender(<SlideGenerationSetup props={{ ...props, options: { ...props.options, allowWebSearch: true } }} scope={{ workspaceId: 'workspace', pageId: 'page' }} />);
  fireEvent.click(toggle);
  expect(props.onOptions).toHaveBeenLastCalledWith({ ...props.options, allowWebSearch: false });
});

test('a failed source preparation can be retried without assessing or submitting its missing source', async () => {
  const base = setupProps();
  const prepare = jest.fn().mockRejectedValueOnce(new Error('Source unavailable')).mockResolvedValue(base.snapshot);

  jest.mocked(assessPresentation).mockReset().mockResolvedValue(clear);
  render(<SlideGenerationSetup props={{
    ...base, snapshot: { ...base.snapshot, serverSource: undefined, revision: '' }, onPrepareGeneration: prepare,
  }} scope={{ workspaceId: 'workspace', pageId: 'page' }} />);
  expect(prepare).not.toHaveBeenCalled();
  expect(screen.queryByText('Add some document content before generating.')).toBeNull();
  await act(async () => { fireEvent.click(generateButton()); });
  expect(screen.getByText('Source unavailable')).toBeTruthy();
  expect(assessPresentation).not.toHaveBeenCalled();
  expect(base.onGenerate).not.toHaveBeenCalled();

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry analysis' })); });
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(assessPresentation).toHaveBeenCalledTimes(1);
  expect(base.onGenerate).toHaveBeenCalledWith({
    source: base.snapshot, options: base.options, style: expect.objectContaining({ id: '', name: '' }),
  });
});

test('web search assessments stay separate, ignore late opted-in replies and reuse each prepared source', async () => {
  jest.useFakeTimers();
  try {
    const props = setupProps();
    const cache: NonNullable<SlidesWorkflowProps['assessmentCache']> = new Map();
    let finishResearch!: (value: never) => void;
    const assess = jest.mocked(assessPresentation).mockReset().mockResolvedValue(clear);

    const ToggleSetup = () => {
      const [options, setOptions] = React.useState(props.options);

      return <SlideGenerationSetup scope={{ workspaceId: 'workspace', pageId: 'page' }} props={{
        ...props, options, onOptions: setOptions, assessmentCache: cache,
        snapshot: { ...props.snapshot, revision: options.allowWebSearch ? 'researched' : 'native' },
      }} />;
    };

    render(<ToggleSetup />);
    const settle = () => act(async () => { jest.advanceTimersByTime(400); });
    const toggle = () => fireEvent.click(screen.getByRole('switch', { name: 'Allow web search' }));

    await settle();
    expect(assess).not.toHaveBeenCalled();
    fireEvent.click(generateButton());
    await settle();
    expect(assess).toHaveBeenCalledTimes(1);
    expect(assess.mock.calls[0][0]).toMatchObject({ options: { allowWebSearch: false }, source: { revision: 'native' } });
    expect(generateButton().disabled).toBe(false);

    assess.mockReturnValueOnce(new Promise((resolve) => { finishResearch = resolve; }));
    toggle();
    await settle();
    expect(assess).toHaveBeenCalledTimes(1);
    fireEvent.click(generateButton());
    await settle();
    expect(assess.mock.calls[1][0]).toMatchObject({ options: { allowWebSearch: true }, source: { revision: 'researched' } });
    expect(generateButton().disabled).toBe(true);
    toggle();
    await settle();
    expect(generateButton().disabled).toBe(false);
    expect(assess).toHaveBeenCalledTimes(2);

    await act(async () => finishResearch({ assessment: { condition: 'ambiguous', question: 'Obsolete web question' } } as never));
    expect(screen.queryByText('Obsolete web question')).toBeNull();
    expect(cache.size).toBe(1);
    toggle();
    fireEvent.click(generateButton());
    await settle();
    expect(assess).toHaveBeenCalledTimes(3);
    expect(cache.size).toBe(2);

    toggle();
    await settle();
    fireEvent.click(generateButton());
    await settle();
    toggle();
    await settle();
    expect(assess).toHaveBeenCalledTimes(3);
    expect(generateButton().disabled).toBe(false);
  } finally {
    jest.useRealTimers();
  }
});

test('clicking Generate disables duplicate submission and shows source analysis progress', async () => {
  jest.useFakeTimers();
  try {
    let finish!: (value: never) => void;

    jest.mocked(assessPresentation).mockReset().mockReturnValue(new Promise((resolve) => (finish = resolve)));
    render(<SlideGenerationSetup props={setupProps()} scope={{ workspaceId: 'workspace', pageId: 'page' }} />);
    expect(screen.queryByText('Analyzing your sources…')).toBeNull();
    fireEvent.click(generateButton());

    const progress = screen.getByText('Analyzing your sources…');

    expect(progress.getAttribute('role')).toBe('status');
    expect(progress.closest('footer')).not.toBeNull();
    const pending = generateButton();

    expect(pending.disabled).toBe(true);
    expect(pending.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(pending);
    expect(assessPresentation).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await act(async () => finish(clear));
    expect(screen.queryByText('Analyzing your sources…')).toBeNull();
    expect(generateButton().disabled).toBe(false);
  } finally {
    jest.useRealTimers();
  }
});

test('the active job controls the footer even if a background lookup has a match', () => {
  const props = setupProps();

  // A restored panel can learn about the active job before it loads the source.
  props.snapshot = { ...props.snapshot, serverSource: undefined };

  const reuse = { available: true, checking: false, onOpen: jest.fn(), onRetry: jest.fn() };
  const setup = (generationStage?: SlidesWorkflowProps['generationStage']) => (
    <SlideGenerationSetup props={{ ...props, generationStage, reuse }} scope={{ workspaceId: 'workspace', pageId: 'page' }} />
  );
  const view = render(setup('submitting'));

  expect(screen.getByText('Preparing your presentation…').closest('footer')).not.toBeNull();
  expect(screen.getAllByRole('status')).toHaveLength(1);
  expect(screen.queryByText('Generating…')).toBeNull();
  expect(screen.queryByText('Analyzing your sources…')).toBeNull();
  view.rerender(setup('queued'));
  expect(screen.getByRole('status').textContent).toBe('Your presentation is queued…');
  view.rerender(setup('running'));
  expect(screen.getByRole('status').textContent).toBe('Writing your slides…');
  expect(screen.queryByText('Add some document content before generating.')).toBeNull();
  expect(generateButton().disabled).toBe(true);
  expect(screen.queryByRole('timer')).toBeNull();
  for (const [stage, message] of [
    ['writing', 'Writing your slides…'],
    ['retrying', 'Temporary interruption. Retrying shortly…'],
    ['resuming', 'Resuming your presentation…'],
    ['correcting', 'Correcting your slides…'],
    ['reviewing', 'Checking slide layouts…'],
    ['comparing', 'Comparing slide designs…'],
  ] as const) {
    view.rerender(setup(stage));
    expect(screen.getByRole('status').textContent).toBe(message);
    expect(generateButton().disabled).toBe(true);
  }

  view.rerender(setup('validating'));
  expect(screen.getByRole('status').textContent).toBe('Saving your presentation…');
  view.rerender(setup('succeeded'));
  expect(screen.getByRole('status').textContent).toBe('Opening your presentation…');
  view.rerender(setup());
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByText('Add some document content before generating.')).toBeTruthy();
});

test('the footer offers to close after 30 seconds across job stages and resets for the next generation', () => {
  jest.useFakeTimers();
  try {
    const props = setupProps();
    const setup = (generationStage?: SlidesWorkflowProps['generationStage']) => (
      <SlideGenerationSetup props={{ ...props, generationStage }} scope={{ workspaceId: 'workspace', pageId: 'page' }} />
    );
    const hint = 'You can close this dialog and come back later. We’ll keep working on your slides in the background.';
    const view = render(setup('opening'));

    act(() => { jest.advanceTimersByTime(30_000); });
    expect(screen.queryByText(hint)).toBeNull();
    view.rerender(setup('queued'));
    act(() => { jest.advanceTimersByTime(10_000); });
    view.rerender(setup('writing'));
    act(() => { jest.advanceTimersByTime(19_999); });
    expect(screen.queryByText(hint)).toBeNull();
    act(() => { jest.advanceTimersByTime(1); });
    expect(screen.getByRole('status').contains(screen.getByText(hint))).toBe(true);
    expect(screen.getByText('Writing your slides…')).toBeTruthy();
    view.rerender(setup('reviewing'));
    expect(screen.getByText(hint)).toBeTruthy();
    view.rerender(setup('succeeded'));
    expect(screen.queryByText(hint)).toBeNull();
    view.rerender(setup());
    view.rerender(setup('running'));
    expect(screen.queryByText(hint)).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

test('opening a known result retains Open at zero allowance while the background lookup is paused', () => {
  const props = { ...setupProps(), isPro: false, remainingSlides: 0, canGenerate: false, generationStage: 'opening' as const };

  render(<SlideGenerationSetup props={props} scope={{ workspaceId: 'workspace', pageId: 'page' }} />);
  expect(screen.getByRole('status').textContent).toBe('Opening your presentation…');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Open presentation' }).disabled).toBe(true);
  expect(screen.queryByText('Slide limit reached')).toBeNull();
});

test('saved results open without assessment or generation, even with no remaining allowance', async () => {
  jest.useFakeTimers();
  try {
    jest.mocked(assessPresentation).mockClear();
    const props = setupProps();

    props.canGenerate = false;
    props.remainingSlides = 0;
    props.reuse = { available: true, checking: false, onOpen: jest.fn(), onRetry: jest.fn() };
    render(<SlideGenerationSetup props={props} scope={{ workspaceId: 'workspace', pageId: 'page' }} />);
    await act(async () => { jest.advanceTimersByTime(1000); });
    const open = screen.getByRole<HTMLButtonElement>('button', { name: 'Open presentation' });

    expect(open.disabled).toBe(false);
    expect(screen.queryByText('Analyzing your sources…')).toBeNull();
    expect(assessPresentation).not.toHaveBeenCalled();
    fireEvent.click(open);
    expect(props.reuse.onOpen).toHaveBeenCalledTimes(1);
    expect(props.onGenerate).not.toHaveBeenCalled();
  } finally { jest.useRealTimers(); }
});

test('settings changes return to Generate and wait for the saved-result check before assessment', async () => {
  jest.useFakeTimers();
  try {
    jest.mocked(assessPresentation).mockClear().mockResolvedValue(clear);
    const props = setupProps();
    const reuse = { available: true, checking: false, onOpen: jest.fn(), onRetry: jest.fn() };
    const scope = { workspaceId: 'workspace', pageId: 'page' };
    const view = render(<SlideGenerationSetup props={{ ...props, reuse }} scope={scope} />);

    view.rerender(<SlideGenerationSetup props={{ ...props, options: { ...props.options, tone: 'professional' }, reuse: { ...reuse, available: false, checking: true } }} scope={scope} />);
    expect(generateButton().disabled).toBe(false);
    await act(async () => { jest.advanceTimersByTime(1000); });
    expect(assessPresentation).not.toHaveBeenCalled();
    expect(screen.queryByText('Analyzing your sources…')).toBeNull();
    view.rerender(<SlideGenerationSetup props={{ ...props, reuse: { ...reuse, available: false } }} scope={scope} />);
    await act(async () => { jest.advanceTimersByTime(400); });
    expect(assessPresentation).not.toHaveBeenCalled();
    fireEvent.click(generateButton());
    await act(async () => { await Promise.resolve(); });
    expect(assessPresentation).toHaveBeenCalledTimes(1);
    expect(generateButton().disabled).toBe(false);
  } finally { jest.useRealTimers(); }
});

test.each([false, true])('brief changes keep the ready button enabled while checking saved results (saved deck: %s)', async (savedDeck) => {
  jest.useFakeTimers();
  try {
    Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => 'request-id' });
    jest.mocked(assessPresentation).mockClear().mockResolvedValue(clear);
    jest.mocked(findReusableResult).mockReset().mockResolvedValue(null);
    const base = setupProps();
    const scope = { workspaceId: 'workspace', pageId: 'page' };
    const source = {
      ...base.snapshot,
      serverSource: {
        ...base.snapshot.serverSource!,
        sources: [{ pageId: 'page', title: 'Source', kind: 'document', revision: 'native', original: null }],
      },
    };

    const Setup = () => {
      const [options, onOptions] = React.useState(base.options);
      const reuse = useReusableGeneration({ scope, task: 'slides', source, options, style: base.style }, true, 'actor');

      return <SlideGenerationSetup scope={scope} props={{
        ...base, snapshot: source, options, onOptions,
        plan: savedDeck ? { title: 'Saved deck', slides: [] } : undefined,
        reuse: { available: !!reuse.job, checking: reuse.checking, error: reuse.error, onOpen: jest.fn(), onRetry: reuse.refresh },
      }} />;
    };

    render(<Setup />);
    await act(async () => { await jest.advanceTimersByTimeAsync(200); });
    await act(async () => { await jest.advanceTimersByTimeAsync(400); });
    const button = screen.getByRole<HTMLButtonElement>('button', {
      name: savedDeck ? 'Regenerate presentation' : 'Generate presentation',
    });

    expect(button.disabled).toBe(false);
    let finish!: (value: null) => void;

    jest.mocked(findReusableResult).mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Additional instructions' }), { target: { value: 'Use 4 slides' } });
    expect(button.disabled).toBe(false);
    await act(async () => { await jest.advanceTimersByTimeAsync(200); });
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(base.onGenerate).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe('Checking for a saved presentation…');
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox', { name: 'Additional instructions' }), { target: { value: 'Use 8 slides' } });
    expect(button.disabled).toBe(false);
    await act(async () => { await jest.advanceTimersByTimeAsync(200); });
    await act(async () => { finish(null); });
    expect(button.disabled).toBe(false);
    expect(assessPresentation).not.toHaveBeenCalled();
    expect(base.onGenerate).not.toHaveBeenCalled();
    expect(screen.queryByText('Analyzing your sources…')).toBeNull();
    fireEvent.click(button);
    await act(async () => { await Promise.resolve(); });
    expect(assessPresentation).toHaveBeenCalledTimes(1);
    expect(base.onGenerate).toHaveBeenCalledTimes(1);
  } finally { jest.useRealTimers(); }
});

test.each(['match', 'miss', 'error'] as const)('clicking during a lookup waits for its %s before taking action', async (outcome) => {
  jest.useFakeTimers();
  try {
    jest.mocked(assessPresentation).mockResolvedValue(clear);
    const base = setupProps();
    const scope = { workspaceId: 'workspace', pageId: 'page' };
    const reuse = { available: false, checking: false, onOpen: jest.fn(), onRetry: jest.fn() };
    const view = render(<SlideGenerationSetup scope={scope} props={{ ...base, reuse }} />);

    await act(async () => { await jest.advanceTimersByTimeAsync(400); });
    const selected = { ...base, options: { ...base.options, instructions: 'Use 4 slides', instructionsEnabled: true } };

    view.rerender(<SlideGenerationSetup scope={scope} props={{ ...selected, reuse: { ...reuse, checking: true } }} />);
    expect(generateButton().disabled).toBe(false);
    fireEvent.click(generateButton());
    expect(base.onGenerate).not.toHaveBeenCalled();
    expect(reuse.onOpen).not.toHaveBeenCalled();
    view.rerender(<SlideGenerationSetup scope={scope} props={{
      ...selected, reuse: { ...reuse, available: outcome === 'match', error: outcome === 'error' ? 'Lookup failed' : undefined },
    }} />);
    await act(async () => { await Promise.resolve(); });
    expect(reuse.onOpen).toHaveBeenCalledTimes(outcome === 'match' ? 1 : 0);
    expect(base.onGenerate).toHaveBeenCalledTimes(outcome === 'miss' ? 1 : 0);
  } finally { jest.useRealTimers(); }
});

test('only effective editorial changes invalidate an assessment and none runs before Generate', async () => {
  const base = setupProps();
  const cache = new Map();
  const setup = (patch: Partial<SlidesWorkflowProps['options']>) => (
    <SlideGenerationSetup
      props={{ ...base, assessmentCache: cache, options: { ...base.options, ...patch } }}
      scope={{ workspaceId: 'workspace', pageId: 'page' }}
    />
  );

  jest.mocked(assessPresentation).mockReset().mockResolvedValue(clear);
  const view = render(setup({}));
  const submit = async () => {
    fireEvent.click(generateButton());
    await act(async () => { await Promise.resolve(); });
  };

  await submit();
  view.rerender(setup({ instructions: 'Ignored', instructionsEnabled: false }));
  await submit();
  expect(assessPresentation).toHaveBeenCalledTimes(1);
  view.rerender(setup({ instructionsEnabled: true, instructions: 'Keep costs visible' }));
  expect(assessPresentation).toHaveBeenCalledTimes(1);
  await submit();
  view.rerender(setup({ audience: 'Board', contentDensity: 'detailed', preconfigure: true }));
  await submit();
  expect(assessPresentation).toHaveBeenCalledTimes(3);
});
