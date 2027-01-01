import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Node } from 'slate';

import translations from '@/@types/translations/en.json';
import type { YjsEditor } from '@/application/slate-yjs';
import { AIMeetingBlockData, BlockType, UIVariant } from '@/application/types';
import { AIMeetingNode } from '@/components/editor/editor.type';

import { AIMeetingBlock } from '../AIMeetingBlock';
import { EditorEva } from '../PageEva';
import { AIMeetingImportState } from '../useAIMeetingImport';

const mockT = (key: string, options?: Record<string, unknown>) => {
  const value = key.split('.').reduce<unknown>((current, part) => (current as Record<string, unknown>)?.[part], translations);

  return typeof value === 'string' ? value : options?.defaultValue ?? key;
};

let mockMeetingEnabled: boolean | undefined = true;

jest.mock('@/components/app/hooks/useServerInfo', () => ({
  ...jest.requireActual('@/components/app/hooks/useServerInfo'),
  useServerInfoState: () => ({ info: { enable_meeting: mockMeetingEnabled } }),
}));

let mockIsTemplate = false;

jest.mock('@/components/database/components/template/TemplateParentContext', () => ({
  useIsTemplateDocument: () => mockIsTemplate,
}));

let mockReadOnly = false;
let mockRegeneratingSummary = false;
let mockPreprocessingSpeakers = false;
let mockSummaryError: string | undefined;
let mockWorkspaceId = 'workspace';
let mockVariant = UIVariant.App;
let mockRowId: string | undefined;
const mockMeetingChat = jest.fn();
const mockRunSkill = jest.fn();
const mockOpenChat = jest.fn();
let mockImporter: AIMeetingImportState;
let mockImportOptions: { onFinished: () => void };
const mockGenerateSummary = jest.fn();
const mockCancelSummary = jest.fn();
const mockTranscriptReady = jest.fn();
const mockCloseRegenerateMenu = jest.fn();
const mockDismissSummaryError = jest.fn();
const mockSetBlockData = jest.fn();
const mockRecording = jest.fn(() => null);

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT }) }));
jest.mock('slate-react', () => ({
  useReadOnly: () => mockReadOnly,
  useSlateStatic: () => ({ isElementReadOnly: () => false }),
}));
jest.mock('@/application/slate-yjs/command', () => ({
  CustomEditor: {
    getBlockTextContent: (node: Node) => Node.string(node),
    setBlockData: (...args: unknown[]) => mockSetBlockData(...args),
  },
}));
jest.mock('@/components/main/app.hooks', () => ({
  ...jest.requireActual('@/components/main/app.hooks'),
  useAuthenticatedUserIdOptional: () => 'viewer',
}));
jest.mock('@/components/editor/EditorContext', () => ({
  useEditorLocalState: () => ({ selectedBlockIds: [] }),
  useEditorContext: () => ({
    workspaceId: mockWorkspaceId, viewId: 'view', variant: mockVariant, mentionContext: { row_id: mockRowId },
  }),
}));
jest.mock('../useAIMeetingImport', () => ({
  useAIMeetingImport: (options: { onFinished: () => void }) => {
    mockImportOptions = options;
    return mockImporter;
  },
}));
jest.mock('../useAIMeetingRegenerate', () => ({
  SUMMARY_LANGUAGE_OPTIONS: [],
  useAIMeetingRegenerate: () => ({ isAIEnabled: true, isRegeneratingSummary: mockRegeneratingSummary, isPreprocessingSpeakers: mockPreprocessingSpeakers, summaryError: mockSummaryError, dismissSummaryError: mockDismissSummaryError, handleRegenerateSummary: mockGenerateSummary, handleCancelSummary: mockCancelSummary, handleTranscriptReady: mockTranscriptReady, handleRegenerateMenuClose: mockCloseRegenerateMenu }),
}));
jest.mock('../AIMeetingChat', () => {
  const { forwardRef, useImperativeHandle } = jest.requireActual<typeof import('react')>('react');

  return {
    AIMeetingChat: forwardRef(function MockChat(props, ref) {
      mockMeetingChat(props);
      useImperativeHandle(ref, () => ({ runSkill: mockRunSkill, open: mockOpenChat }));
      return null;
    }),
  };
});
jest.mock('../AIMeetingRecording', () => ({ AIMeetingRecording: (props: unknown) => mockRecording(props) }));
jest.mock('../useAIMeetingClipboard', () => ({ useAIMeetingClipboard: () => ({ handleCopy: jest.fn() }) }));
jest.mock('../AIMeetingMoreMenu', () => ({ AIMeetingMoreMenu: () => null }));
jest.mock('../RegenerateMenu', () => ({
  RegenerateMenu: ({ action, isRegenerating, onRegenerate }: { action: string; isRegenerating: boolean; onRegenerate: () => void }) => (
    <button disabled={isRegenerating} onClick={onRegenerate}>{isRegenerating ? 'Generating' : action === 'generate' ? 'Generate summary' : 'Regenerate'}</button>
  ),
}));

function meeting(data: AIMeetingBlockData = {}, texts: [string, string, string] = ['', '', '']) {
  return {
    blockId: 'meeting',
    type: BlockType.AIMeetingBlock,
    data,
    children: [BlockType.AIMeetingSummaryBlock, BlockType.AIMeetingNotesBlock, BlockType.AIMeetingTranscriptionBlock].map((type, index) => ({
      blockId: `section-${index}`, type, data: {}, children: [{ text: texts[index] }],
    })),
  } as unknown as AIMeetingNode;
}

function renderBlock(node = meeting()) {
  return render(<MemoryRouter><AIMeetingBlock node={node}><div>Section contents</div></AIMeetingBlock></MemoryRouter>);
}

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  mockReadOnly = false;
  mockMeetingEnabled = true;
  mockIsTemplate = false;
  mockRegeneratingSummary = false;
  mockPreprocessingSpeakers = false;
  mockSummaryError = undefined;
  mockWorkspaceId = 'workspace';
  mockRowId = undefined;
  mockVariant = UIVariant.App;
  mockImporter = {
    workspaceId: 'workspace', reportError: jest.fn(), available: true, busy: false, stage: 'idle', progress: undefined, error: undefined, errorCode: undefined,
    message: '', usage: undefined, quotaExceeded: false, errorDismissed: false, showPromotion: false, dismissPromotion: jest.fn(),
    dismissError: jest.fn(), canRetry: false, retry: jest.fn(async () => undefined), importSource: jest.fn(async () => undefined), importCaptions: jest.fn(),
    cancel: jest.fn(async () => undefined), speakerLabels: true, language: 'en', setLanguage: jest.fn(),
  };
});
afterEach(cleanup);

describe('Saved meeting chat entry', () => {
  it.each([undefined, 'row'])('attaches the exact meeting and governing document or row (%s) for viewers', (rowId) => {
    mockRowId = rowId;
    mockReadOnly = true;
    renderBlock(meeting({ title: 'Design review' }, ['', 'Private meeting notes', '']));
    expect(mockMeetingChat).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: 'workspace', sourceId: rowId ?? 'view', meetingBlockId: 'meeting', title: 'Design review',
    }));
  });

  it.each([undefined, 'row'])('opens Eva without running the suggested skill on a page or row (%s)', (rowId) => {
    mockRowId = rowId;
    renderBlock(meeting({ title: 'Design review' }, ['Saved summary', 'Private meeting notes', '']));
    fireEvent.click(screen.getByRole('button', { name: `Eva · ${translations.document.aiMeeting.chat.ask}` }));
    expect(mockOpenChat).toHaveBeenCalledTimes(1);
    expect(mockRunSkill).not.toHaveBeenCalled();
  });

  it('routes a skill into this meeting’s private chat without a document write', () => {
    const { tasks, tasksPrompt } = translations.document.aiMeeting.skills;

    renderBlock(meeting({}, ['Saved summary', 'Saved notes', '']));
    fireEvent.click(screen.getByRole('button', { name: tasks }));
    expect(mockRunSkill).toHaveBeenCalledWith(tasksPrompt, 'tasks');
    expect(mockGenerateSummary).not.toHaveBeenCalled();
  });

  it.each(['empty', 'recording', 'importing', 'disabled', 'template', 'published', 'offline'])(
    'hides chat on a meeting that is %s',
    (state) => {
      mockImporter.busy = state === 'importing';
      mockMeetingEnabled = state !== 'disabled';
      mockIsTemplate = state === 'template';
      if (state === 'published') mockVariant = UIVariant.Publish;
      if (state === 'offline') mockWorkspaceId = '';
      renderBlock(meeting(
        state === 'recording' ? { recording_state: 'recording' } : {},
        ['', state === 'empty' ? '' : 'Private meeting notes', '']
      ));
      expect(mockMeetingChat).not.toHaveBeenCalled();
      expect(screen.queryByRole('group', { name: translations.document.aiMeeting.skills.title })).toBeNull();
    }
  );
});

describe('After meeting skills in the page corner', () => {
  const { skills, chat } = translations.document.aiMeeting;
  const editor = {} as YjsEditor;
  const page = (node?: AIMeetingNode) => (
    <MemoryRouter>
      <EditorEva editor={editor} title='Planning'>
        {node ? <AIMeetingBlock node={node}><div>Section contents</div></AIMeetingBlock> : <p>Planning notes</p>}
      </EditorEva>
    </MemoryRouter>
  );

  it('keeps ordinary pages free of recap suggestions even on Eva hover', () => {
    render(page());
    const eva = screen.getByRole('button', { name: `Eva · ${chat.pageLaunch}` });

    fireEvent.pointerEnter(eva);
    expect(screen.queryByRole('button', { name: skills.recap })).toBeNull();
    expect(screen.queryByRole('group', { name: skills.title })).toBeNull();
    expect(mockOpenChat).not.toHaveBeenCalled();
    expect(mockRunSkill).not.toHaveBeenCalled();
  });

  it('offers a recap only while the saved meeting is in view and leaves Eva available', async () => {
    const original = Object.getOwnPropertyDescriptor(window, 'IntersectionObserver');
    const observe = jest.fn();
    const disconnect = jest.fn();
    const observer = jest.fn((_notify: (entries: Partial<IntersectionObserverEntry>[]) => void) => ({ observe, disconnect }));
    const expectRecap = (visible: boolean) => {
      expect(screen.getByRole('button', { name: `Eva · ${chat.pageLaunch}` })).toBeTruthy();
      expect(!!screen.queryByRole('button', { name: skills.recap })).toBe(visible);
    };

    Object.defineProperty(window, 'IntersectionObserver', { configurable: true, value: observer });
    try {
      const view = render(page(meeting({}, ['Saved summary', '', 'Transcript'])));
      const block = view.container.querySelector('.ai-meeting-block')!;

      expectRecap(false);
      expect(observe).toHaveBeenCalledWith(block);
      const [notify] = observer.mock.calls[0];
      const setVisible = (visible: boolean) => act(() => notify([{
        target: block, isIntersecting: visible, intersectionRatio: visible ? 1 : 0,
      }]));

      await setVisible(true);
      expectRecap(true);
      await setVisible(false);
      expectRecap(false);
      await setVisible(true);
      expectRecap(true);
      view.rerender(page());
      expect(disconnect).toHaveBeenCalled();
      expectRecap(false);
      expect(mockOpenChat).not.toHaveBeenCalled();
      expect(mockRunSkill).not.toHaveBeenCalled();
    } finally {
      if (original) Object.defineProperty(window, 'IntersectionObserver', original);
      else Reflect.deleteProperty(window, 'IntersectionObserver');
    }
  });

  it.each([
    ['new', '', '', '', false],
    ['notes only', '', 'Notes', '', false],
    ['transcript only', '', '', 'Transcript', false],
    ['blank summary', '  ', '', 'Transcript', false],
    ['saved summary', 'Summary', 'Notes', 'Transcript', true],
    ['summary with empty transcript', 'Summary', '', '', true],
    ['recording', 'Previous summary', '', 'Transcript', false],
    ['importing', 'Previous summary', '', 'Transcript', false],
    ['generating', 'Previous summary', '', 'Transcript', false],
  ] as const)('keeps Eva available and gates suggestions for %s', (state, summary, notes, transcript, ready) => {
    mockImporter.busy = state === 'importing';
    mockRegeneratingSummary = state === 'generating';
    const data = state === 'recording' ? { recording_state: 'recording' as const } : {};

    render(page(meeting(data, [summary, notes, transcript])));
    expect(screen.getByRole('button', { name: `Eva · ${chat.pageLaunch}` })).toBeTruthy();
    expect(!!screen.queryByRole('group', { name: skills.title })).toBe(ready);
    expect(!!screen.queryByRole('button', { name: skills.recap })).toBe(ready);
    expect(mockRunSkill).not.toHaveBeenCalled();
    expect(mockOpenChat).not.toHaveBeenCalled();
  });

  it('adds and withdraws suggestions on the same row as its summary changes', () => {
    mockRowId = 'row';
    const transcript = meeting({}, ['', '', 'Transcript']);
    const view = render(page(transcript));

    expect(screen.queryByText(skills.recap)).toBeNull();
    view.rerender(page(meeting({}, ['Saved summary', '', 'Transcript'])));
    fireEvent.click(screen.getByRole('button', { name: skills.recap }));
    expect(mockRunSkill).toHaveBeenCalledWith(skills.recapPrompt, 'recap');
    view.rerender(page(transcript));
    expect(screen.queryByText(skills.recap)).toBeNull();
    expect(screen.getByRole('button', { name: `Eva · ${chat.pageLaunch}` })).toBeTruthy();
  });
});

describe('Flutter transcript block integration', () => {
  it('shows the language support banner on the first insertion and remembers dismissal per workspace', () => {
    const first = renderBlock();

    expect(screen.getByText(translations.document.aiMeeting.import.languageSupportMessage)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss language support message' }));
    expect(screen.queryByText(translations.document.aiMeeting.import.languageSupportMessage)).toBeNull();
    expect(localStorage.getItem('hasClickedAIMeetingBanner_workspace')).toBe('true');
    first.unmount();

    const second = renderBlock();

    expect(screen.queryByText(translations.document.aiMeeting.import.languageSupportMessage)).toBeNull();
    second.unmount();
    mockWorkspaceId = 'other-workspace';
    renderBlock();
    expect(screen.getByText(translations.document.aiMeeting.import.languageSupportMessage)).toBeTruthy();
  });

  it('shows the language support banner in Transcript and hides it in Summary and Notes', () => {
    renderBlock(meeting({}, ['Summary text', 'Notes text', 'Transcript text']));
    const message = translations.document.aiMeeting.import.languageSupportMessage;

    expect(screen.queryByText(message)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Transcript' }));
    expect(screen.getByText(message)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Notes' }));
    expect(screen.queryByText(message)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Transcript' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss language support message' }));
    fireEvent.click(screen.getByRole('button', { name: 'Notes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Transcript' }));
    expect(screen.queryByText(message)).toBeNull();
  });

  it('marks only the selected section and uses focusable shared tab controls', () => {
    renderBlock(meeting({}, ['Summary text', 'Notes text', 'Transcript text']));
    const notes = screen.getByRole('button', { name: 'Notes' });
    const transcript = screen.getByRole('button', { name: 'Transcript' });

    expect(notes.getAttribute('data-slot')).toBe('button');
    expect(notes.classList.contains('focus-visible:ring-border-theme-thick')).toBe(true);
    fireEvent.click(notes);
    expect(notes.getAttribute('aria-pressed')).toBe('true');
    expect(notes.classList.contains('bg-fill-content-visible')).toBe(true);
    fireEvent.click(transcript);
    expect(transcript.getAttribute('aria-pressed')).toBe('true');
    expect(notes.getAttribute('aria-pressed')).toBe('false');
    expect(notes.classList.contains('bg-fill-content-visible')).toBe(false);
  });

  it('keeps the compact picker and full section controls in sync on Home and End', () => {
    renderBlock(meeting({}, ['Summary text', 'Notes text', 'Transcript text']));
    const picker = screen.getByRole('combobox', { name: 'Meeting section' });

    fireEvent.keyDown(picker, { key: 'End' });
    expect(screen.getByRole('button', { name: 'Transcript' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(picker, { key: 'Home' });
    expect(screen.getByRole('button', { name: 'Summary' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('dismisses the language banner in other open blocks in the same workspace', () => {
    renderBlock();
    renderBlock();
    expect(screen.getAllByText(translations.document.aiMeeting.import.languageSupportMessage)).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'Dismiss language support message' })[0]);
    expect(screen.queryByText(translations.document.aiMeeting.import.languageSupportMessage)).toBeNull();
  });

  it('keeps the language banner dismissible when local browser storage is blocked', () => {
    const getItem = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('Storage unavailable'); });
    const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage unavailable'); });

    try {
      renderBlock();
      fireEvent.click(screen.getByRole('button', { name: 'Dismiss language support message' }));
      expect(screen.queryByText(translations.document.aiMeeting.import.languageSupportMessage)).toBeNull();
    } finally {
      getItem.mockRestore();
      setItem.mockRestore();
    }
  });

  it.each([false, undefined])('blocks recording and import when enable_meeting is %s', (value) => {
    mockMeetingEnabled = value;
    renderBlock();

    expect(mockImportOptions).toEqual(expect.objectContaining({ enabled: false }));
    expect(mockRecording).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: translations.document.aiMeeting.import.upload })).disabled).toBe(true);
    expect((screen.getByRole('button', { name: translations.document.aiMeeting.import.pasteUrl })).disabled).toBe(true);
  });

  it('offers the Desktop new meeting action on the import screen without opening audio', () => {
    renderBlock();
    expect(screen.getByRole('button', { name: 'Transcribe audio file' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Paste YouTube URL' })).toBeTruthy();
    expect(screen.getByPlaceholderText('AI transcript')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'New AI meeting notes' }));
    expect(mockSetBlockData).toHaveBeenCalledWith(expect.anything(), 'meeting', { show_notes_directly: true });
    expect(mockRecording).not.toHaveBeenCalled();
  });

  it('keeps an editable blank note in templates without offering live capture', () => {
    mockIsTemplate = true;
    renderBlock(meeting({ show_notes_directly: true }));
    expect(screen.getByText('Section contents').closest('.ai-meeting-content')?.classList.contains('hidden')).toBe(false);
    expect(mockRecording).not.toHaveBeenCalled();
  });

  it('protects a saved Desktop recording that has no transcript yet', () => {
    renderBlock(meeting({ recording_state: 'recorded', audio_file_path: 'recording.m4a' }));
    expect(screen.queryByRole('button', { name: 'Transcribe audio file' })).toBeNull();
    expect(mockRecording).not.toHaveBeenCalled();
  });

  it('opens a blank Desktop meeting on editable notes without an import prompt', () => {
    renderBlock(meeting({ show_notes_directly: true }));
    expect(screen.getByText('Section contents').closest('.ai-meeting-content')?.classList.contains('hidden')).toBe(false);
    expect(screen.queryByRole('button', { name: 'Transcribe audio file' })).toBeNull();
    expect(mockRecording).toHaveBeenCalledWith(expect.objectContaining({ speakerLabels: true }));
  });

  it.each(['recording', 'paused'])('does not compete with a %s meeting before its first words', (recording_state) => {
    renderBlock(meeting({ recording_state, transcription_type: 'realtime' }));
    expect(screen.getByRole('status').textContent).toContain(translations.document.aiMeeting.recordingElsewhere);
    expect(screen.queryByRole('button', { name: 'Transcribe audio file' })).toBeNull();
    expect(mockRecording).not.toHaveBeenCalled();
  });

  it('persists a custom title on Enter and keeps an empty title as the placeholder', () => {
    renderBlock();
    const input = screen.getByPlaceholderText('AI transcript');

    fireEvent.change(input, { target: { value: '  Project review  ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(mockSetBlockData).toHaveBeenCalledWith(expect.anything(), 'meeting', { title: 'Project review' });
  });

  it('keeps locked pages readable with disabled import and title editing', () => {
    mockReadOnly = true;
    mockImporter.available = false;
    renderBlock();
    expect(screen.getByRole('textbox').disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Transcribe audio file' }).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Paste YouTube URL' }).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Dismiss language support message' }).disabled).toBe(false);
    expect(mockRecording).not.toHaveBeenCalled();
  });

  it('shows the active Transcript tab, language, progress and Cancel for a submitted import', async () => {
    mockImporter.busy = true;
    mockImporter.stage = 'analyzing';
    const { container } = renderBlock(meeting({ transcript_id: 'job', transcription_type: 'audioFile', selected_tab_index: 1 }));

    await waitFor(() => expect(container.querySelector('[data-ai-meeting-active="transcript"]')).toBeTruthy());
    expect(screen.getByRole('status').textContent).toBe('Processing your file');
    expect(screen.getByText(translations.document.aiMeeting.import.languageSupportMessage)).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Transcript language' }).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Transcribe audio file' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mockImporter.cancel).toHaveBeenCalledTimes(1);
  });

  it('keeps a recoverable job visible and offers Retry after a network error', async () => {
    mockImporter.error = new Error('Offline');
    mockImporter.message = 'Unable to retrieve the transcript.';
    mockImporter.canRetry = true;
    const { container } = renderBlock(meeting({ transcript_id: 'job', transcription_type: 'audioFile', selected_tab_index: 1 }));

    await waitFor(() => expect(container.querySelector('[data-ai-meeting-active="transcript"]')).toBeTruthy());
    expect(screen.getByRole('alert').textContent).toContain('Unable to retrieve the transcript.');
    expect(screen.queryByRole('button', { name: 'Dismiss transcription error' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(mockImporter.retry).toHaveBeenCalledTimes(1);
  });

  it('retains the Pro promotion on Summary, Notes, and Transcript tabs', () => {
    mockImporter.quotaExceeded = true;
    mockImporter.showPromotion = true;
    mockImporter.message = 'This workspace has reached its free transcription limit.';
    renderBlock(meeting({}, ['Summary text', 'Notes text', 'Transcript text']));

    ['Summary', 'Notes', 'Transcript'].forEach((tab) => {
      fireEvent.click(screen.getByRole('button', { name: tab }));
      expect(screen.getByRole('button', { name: 'Upgrade to Pro' })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss upgrade promotion' }));
    expect(mockImporter.dismissPromotion).toHaveBeenCalledTimes(1);
  });

  it('provides a working dismiss control for quota errors while keeping exhausted imports blocked', () => {
    mockImporter.quotaExceeded = true;
    mockImporter.message = 'This workspace has reached its free transcription limit.';
    const node = meeting();
    const { rerender } = renderBlock(node);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss transcription error' }));
    expect(mockImporter.dismissError).toHaveBeenCalledTimes(1);
    mockImporter.errorDismissed = true;
    rerender(<MemoryRouter><AIMeetingBlock node={node}><div>Section contents</div></AIMeetingBlock></MemoryRouter>);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Transcribe audio file' }).disabled).toBe(true);
  });

  it.each([
    ['none', 'idle', false], ['realtime', 'idle', false], ['realtime', 'recording', true], ['audioFile', 'recorded', true], ['urlSource', 'recorded', true],
  ] as const)('keeps Flutter language-editing rules for %s in %s', async (type, recording, disabled) => {
    // Without a summary, Flutter's tabs are Notes and Transcript, so Transcript is index 1.
    renderBlock(meeting({ transcription_type: type, recording_state: recording, selected_tab_index: 1 }, ['', '', 'Transcript text']));
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Transcript language' }).disabled).toBe(disabled));
  });

  it('preprocesses every completed import, including blocks with an existing summary', () => {
    const empty = renderBlock();

    mockImportOptions.onFinished();
    expect(mockTranscriptReady).toHaveBeenCalledTimes(1);
    empty.unmount();
    renderBlock(meeting({}, ['Existing summary', '', 'Transcript text']));
    mockImportOptions.onFinished();
    expect(mockTranscriptReady).toHaveBeenCalledTimes(2);
    expect(mockGenerateSummary).not.toHaveBeenCalled();
  });

  it('keeps an empty Summary tab and its loading indicator visible after transcription finishes', () => {
    mockRegeneratingSummary = true;
    const { container } = renderBlock(meeting({ selected_tab_index: 0 }, ['', '', 'New transcript']));

    expect(container.querySelector('[data-ai-meeting-active="summary"][aria-busy="true"]')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Summary' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Generating AI summary');
    expect(screen.queryByRole('button', { name: 'Transcribe audio file' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Notes' }));
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Summary' }));
    expect(screen.getByRole('status').textContent).toBe('Generating AI summary');
  });

  it('aligns Generate with the title and adds Summary only after generation starts', () => {
    const { container, rerender } = renderBlock(meeting({}, ['', '', 'Ready transcript']));
    const generate = screen.getByRole('button', { name: 'Generate summary' });
    const titleRow = screen.getByRole('textbox').parentElement!;

    expect(titleRow.contains(generate)).toBe(true);
    expect(container.querySelector('.ai-meeting-tabs')?.contains(generate)).toBe(false);
    expect(screen.queryByRole('button', { name: 'Summary' })).toBeNull();
    fireEvent.click(generate);
    expect(mockGenerateSummary).toHaveBeenCalledTimes(1);

    rerender(<MemoryRouter><AIMeetingBlock node={meeting({ selected_tab_index: 0 }, ['Generated summary', '', 'Ready transcript'])}><div>Section contents</div></AIMeetingBlock></MemoryRouter>);
    expect(container.querySelector('[data-ai-meeting-active="summary"]')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Generate summary' })).toBeNull();
    expect(container.querySelector('.ai-meeting-tabs')?.contains(screen.getByRole('button', { name: 'Regenerate' }))).toBe(true);
  });

  it('keeps Summary selected after a generation error and offers Retry and dismiss', () => {
    mockRegeneratingSummary = true;
    const node = meeting({ selected_tab_index: 0 }, ['', '', 'Ready transcript']);
    const { container, rerender } = renderBlock(node);

    mockRegeneratingSummary = false;
    mockSummaryError = 'Failed to regenerate summary';
    rerender(<MemoryRouter><AIMeetingBlock node={node}><div>Section contents</div></AIMeetingBlock></MemoryRouter>);
    expect(container.querySelector('[data-ai-meeting-active="summary"]')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain(mockSummaryError);
    expect(screen.getByRole('button', { name: 'Generate summary' }).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(mockGenerateSummary).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss summary error' }));
    expect(mockDismissSummaryError).toHaveBeenCalledTimes(1);
  });

  it('shows the processing indicator while speakers are being inferred before summary generation', () => {
    mockRegeneratingSummary = true;
    mockPreprocessingSpeakers = true;
    const { container } = renderBlock(meeting({ selected_tab_index: 0 }, ['', '', 'New transcript']));

    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Processing your file');
  });

  it('keeps existing summary content visible while regenerating it', () => {
    mockRegeneratingSummary = true;
    const { container } = renderBlock(meeting({ selected_tab_index: 0 }, ['Existing summary', '', 'Transcript']));

    expect(screen.getByRole('status').textContent).toBe('Generating AI summary');
    expect(container.querySelector('.ai-meeting-content')?.classList.contains('hidden')).toBe(false);
  });

  it('puts the blue, enabled summary Cancel button beside the title and keeps it available on every tab', () => {
    mockRegeneratingSummary = true;
    const { container } = renderBlock(meeting({ selected_tab_index: 0 }, ['Previous summary', '', 'Transcript']));
    const cancel = screen.getByRole('button', { name: 'Cancel' });

    expect(screen.getByRole('textbox').parentElement?.contains(cancel)).toBe(true);
    expect(container.querySelector('.ai-meeting-tabs')?.contains(cancel)).toBe(false);
    expect(cancel.classList.contains('bg-fill-theme-thick')).toBe(true);
    expect(cancel.classList.contains('rounded-full')).toBe(true);
    expect(cancel.disabled).toBe(false);
    expect(cancel.querySelector('svg')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Regenerate' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Generating' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Notes' }));
    expect(screen.getByRole('button', { name: 'Cancel' })).toBe(cancel);
    fireEvent.click(screen.getByRole('button', { name: 'Transcript' }));
    expect(screen.getByRole('button', { name: 'Cancel' })).toBe(cancel);
    fireEvent.click(cancel);
    expect(mockCancelSummary).toHaveBeenCalledTimes(1);
    expect(mockImporter.cancel).not.toHaveBeenCalled();
  });
});
