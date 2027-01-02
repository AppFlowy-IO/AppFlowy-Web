import { act, renderHook, waitFor } from '@testing-library/react';

import { getMeetingSettings, type MeetingSettings } from '@/application/integrations/meeting-settings';
import { getMeetingUsage } from '@/application/services/js-services/http/meeting-api';
import type { WorkspaceUsageAndLimit } from '@/application/types';

import { useAIMeetingImport } from '../useAIMeetingImport';

const mockEditor = {};
let mockUser: string;
let mockWorkspace: string;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('slate-react', () => ({ useSlateStatic: () => mockEditor }));
jest.mock('@/components/editor/EditorContext', () => ({ useEditorContext: () => ({ workspaceId: mockWorkspace }) }));
jest.mock('@/components/app/hooks/useServerInfo', () => ({ useIsOfficialHosted: () => true }));
jest.mock('@/components/app/hooks/useSubscriptionPlan', () => ({ useSubscriptionPlan: () => ({}) }));
jest.mock('@/components/main/app.hooks', () => ({ useAuthenticatedUserIdOptional: () => mockUser, useCurrentUserOptional: () => undefined }));
jest.mock('@/application/integrations/meeting-settings', () => ({ getMeetingSettings: jest.fn() }));
jest.mock('@/application/services/js-services/http/meeting-api', () => ({ getMeetingUsage: jest.fn() }));

const settings: MeetingSettings = {
  revision: 'one',
  preferences: { speakerLabels: false, transcriptLanguage: 'ja', autoShare: false, retention: 'never', filingRules: [] },
};
const exhausted = { ai_transcription_seconds: 10, ai_transcription_seconds_limit: 10 } as WorkspaceUsageAndLimit;

function mountBlock(blockId: string) {
  return renderHook(() =>
    useAIMeetingImport({
      blockId,
      data: {},
      transcriptBlockId: blockId + '-transcript',
      hasTranscript: false,
      isEmptyMeeting: true,
      enabled: true,
      readOnly: false,
      onFinished: jest.fn(),
    })
  );
}

beforeEach(() => {
  mockUser = 'alice';
  mockWorkspace = 'work';
  jest.mocked(getMeetingSettings).mockReset().mockResolvedValue(settings);
  jest.mocked(getMeetingUsage).mockReset().mockResolvedValue(exhausted);
});

afterEach(() => {
  jest.restoreAllMocks();
});

it('starts one usage check alongside settings, gates audio, and refreshes all blocks from a single focus listener', async () => {
  let finish!: (settings: MeetingSettings) => void;

  jest.mocked(getMeetingSettings).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  const add = jest.spyOn(window, 'addEventListener');
  const remove = jest.spyOn(window, 'removeEventListener');
  const blocks = ['a', 'b', 'c'].map(mountBlock);

  await waitFor(() => expect(blocks[0].result.current.quotaExceeded).toBe(true));
  expect(getMeetingUsage).toHaveBeenCalledTimes(1);
  expect(getMeetingSettings).toHaveBeenCalledTimes(1);
  expect(blocks.every(({ result }) => !result.current.available)).toBe(true);
  await act(async () => finish(settings));
  for (const { result } of blocks) {
    expect(result.current).toMatchObject({ available: true, speakerLabels: false, language: 'ja' });
  }

  expect(getMeetingUsage).toHaveBeenCalledTimes(1);
  const focus = add.mock.calls.filter(([event]) => event === 'focus');

  expect(focus).toHaveLength(1);
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
  expect(getMeetingUsage).toHaveBeenCalledTimes(2);
  expect(getMeetingSettings).toHaveBeenCalledTimes(2);
  blocks.forEach(({ unmount }) => unmount());
  expect(remove).toHaveBeenCalledWith('focus', focus[0][1]);
});

it('only cancels the shared transport when the last consumer leaves', async () => {
  jest.mocked(getMeetingUsage).mockReturnValueOnce(new Promise(() => undefined));
  const a = mountBlock('a');
  const b = mountBlock('b');

  await waitFor(() => expect(getMeetingUsage).toHaveBeenCalledTimes(1));
  const signal = jest.mocked(getMeetingUsage).mock.calls[0][1];

  a.unmount();
  expect(signal?.aborted).toBe(false);
  b.unmount();
  expect(signal?.aborted).toBe(true);
});

it('keeps pending usage isolated between accounts and workspaces', async () => {
  jest.mocked(getMeetingUsage).mockImplementation(() => new Promise(() => undefined));
  const a = mountBlock('a');

  mockUser = 'bob';
  const b = mountBlock('b');

  mockWorkspace = 'other';
  const c = mountBlock('c');

  await waitFor(() => expect(getMeetingUsage).toHaveBeenCalledTimes(3));
  a.unmount();
  b.unmount();
  c.unmount();
});
