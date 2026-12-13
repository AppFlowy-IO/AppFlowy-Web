import { act, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';

import { RelatedViews } from '@/components/chat/components/chat-input/related-views';
import { useChatSettingsLoader } from '@/components/chat/hooks/use-chat-settings-loader';
import { ChatSettings, View, ViewLayout } from '@/components/chat/types';
import { CheckStatus } from '@/components/chat/types/checkbox';

const SAVE_DELAY = 500;
const mockToastError = jest.fn();
let saved: ChatSettings;
let saves: { sources?: string[]; succeed: () => void; fail: () => void }[];
let mockMessages: unknown;

const mockRequest = {
  getChatSettings: async () => ({ ...saved, rag_ids: [...saved.rag_ids] }),
  updateChatSettings: (payload: Partial<ChatSettings>) =>
    new Promise<void>((resolve, reject) => {
      saves.push({
        sources: payload.rag_ids,
        succeed: () => {
          saved = { ...saved, ...payload };
          resolve();
        },
        fail: () => reject(new Error('Could not save')),
      });
    }),
};

jest.mock('lodash-es/debounce', () => ({
  __esModule: true,
  // The shared mock calls its function at once. Ticks here overlap the saves of earlier ones.
  default: (save: (...args: unknown[]) => unknown, delay: number) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let args: unknown[] = [];
    let result: unknown;
    const cancel = () => {
      clearTimeout(timer);
      timer = undefined;
    };

    const flush = () => {
      if (timer === undefined) return result;
      cancel();
      result = save(...args);
      return result;
    };

    const debounced = (...latest: unknown[]) => {
      cancel();
      args = latest;
      timer = setTimeout(flush, delay);
    };

    return Object.assign(debounced, { cancel, flush });
  },
}));
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('sonner', () => ({ toast: { error: (message: string) => mockToastError(message) } }));
jest.mock('framer-motion', () => ({
  motion: { div: ({ children }: { children: ReactNode }) => <div>{children}</div> },
}));
jest.mock('@/components/ui/popover', () => ({
  Popover: ({ children }: { children: ReactNode }) => <>{children}</>,
  PopoverTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  PopoverContent: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
jest.mock('@/components/chat/components/ui/search-input', () => ({ SearchInput: () => null }));
jest.mock('@/components/chat/components/chat-input/related-views/spaces', () => ({
  Spaces: ({ spaces, getCheckStatus, onToggle }: {
    spaces: View[]; getCheckStatus: (view: View) => CheckStatus; onToggle: (view: View) => void;
  }) => (
    <>
      {spaces[0]?.children.map((view) => (
        <input
          key={view.view_id}
          type='checkbox'
          aria-label={view.name}
          checked={getCheckStatus(view) === CheckStatus.Checked}
          onChange={() => onToggle(view)}
        />
      ))}
    </>
  ),
}));
jest.mock('@/components/chat/chat/context', () => ({
  useChatContext: () => ({ chatId: 'chat', requestInstance: mockRequest }),
}));
jest.mock('@/components/chat/provider/messages-handler-provider', () => ({
  useMessagesHandlerContext: () => mockMessages,
}));

function page(id: string, children: View[] = []): View {
  return {
    view_id: id,
    name: id,
    icon: null,
    layout: ViewLayout.Document,
    extra: { is_space: false },
    children,
    is_private: false,
  };
}

const ragScopeState = { status: 'ready', parentView: page('Parent', [page('A'), page('B'), page('C')]), scopedSettings: null };
const refreshRagScope = jest.fn();
const registerChatSettingsFlush = () => () => undefined;

function Picker() {
  const { chatSettings, fetchChatSettings, updateChatSettings } = useChatSettingsLoader();

  useEffect(() => {
    void fetchChatSettings();
  }, [fetchChatSettings]);
  mockMessages = {
    chatSettings, updateChatSettings, registerChatSettingsFlush, questionSending: false, ragScopeState, refreshRagScope,
  };

  return <RelatedViews />;
}

async function openPicker(ragIds: string[] = []) {
  saved = {
    name: 'Chat', source_mode: 'selected', rag_ids: ragIds, metadata: {}, full_workspace: false, web_search_enabled: false,
  };
  render(<Picker />);
  await wait();
}

async function wait(ms = 0) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

function tick(name: string) {
  fireEvent.click(screen.getByRole('checkbox', { name }));
}

function ticked() {
  return screen.getAllByRole<HTMLInputElement>('checkbox').filter(({ checked }) => checked)
    .map((checkbox) => checkbox.getAttribute('aria-label'));
}

async function finishSave(outcome: 'succeed' | 'fail') {
  saves.shift()?.[outcome]();
  await wait();
}

/** Lets every choice still waiting reach the server. */
async function settle() {
  await wait(SAVE_DELAY);
  while (saves.length) await finishSave('succeed');
}

describe('sources ticked while an earlier choice is being saved', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockToastError.mockClear();
    saves = [];
  });

  afterEach(() => jest.useRealTimers());

  it.each(['succeed', 'fail'] as const)('stay ticked and are all saved when that save ends (%s)', async (outcome) => {
    await openPicker();
    tick('A');
    await wait(SAVE_DELAY);
    expect(saves[0].sources).toEqual(['A']);

    tick('B');
    await finishSave(outcome);
    expect(ticked()).toEqual(['A', 'B']);
    expect(screen.getByTestId('chat-input-related-views').textContent).toBe('2');

    tick('C');
    await settle();
    expect(saved.rag_ids).toEqual(['A', 'B', 'C']);
    expect(ticked()).toEqual(['A', 'B', 'C']);
  });

  it('return to the saved sources when they cannot be saved', async () => {
    await openPicker();
    tick('A');
    await wait(SAVE_DELAY);
    await finishSave('fail');

    expect(mockToastError).toHaveBeenCalledWith('Could not save');
    expect(ticked()).toEqual([]);
  });

  it('are dropped by a search of the whole workspace', async () => {
    // A saved source outside these pages offers the button.
    await openPicker(['A', 'outside']);
    tick('B');
    await wait(SAVE_DELAY);
    tick('C');
    fireEvent.click(screen.getByText('chat.sourceReferences.searchWorkspace'));
    expect(ticked()).toEqual([]);
    await settle();

    expect(saved).toMatchObject({ rag_ids: [], source_mode: 'workspace', full_workspace: true });
    expect(ticked()).toEqual([]);
    expect(screen.getByTestId('chat-input-related-views').textContent).toBe('chat.sourcesChip.all');
  });

  it('do not bring back the sources that a search of the whole workspace dropped', async () => {
    await openPicker(['outside']);
    fireEvent.click(screen.getByText('chat.sourceReferences.searchWorkspace'));
    tick('A');
    await settle();

    expect(saved).toMatchObject({ rag_ids: ['A'], source_mode: 'selected', full_workspace: false });
    expect(screen.getByTestId('chat-input-related-views').textContent).toBe('1');
  });
});
