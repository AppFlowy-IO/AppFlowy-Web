import { render, screen } from '@testing-library/react';
import { createInstance } from 'i18next';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';

import en from '@/@types/translations/en.json';
import { RelatedViews } from '@/components/chat/components/chat-input/related-views';
import { type ChatSettings, type ChatSourceMode, type View, ViewLayout } from '@/components/chat/types';
import type { ChatMention } from '@/components/chat/types/mention';

const PLAN = '11111111-1111-4111-8111-111111111111';
const ROADMAP = '33333333-3333-4333-8333-333333333333';
const ANNIE = '22222222-2222-4222-8222-222222222222';
const EVA = '44444444-4444-4444-8444-444444444444';

const i18n = createInstance();
let mockSettings: ChatSettings | null;
let mockParent: View;

jest.mock('framer-motion', () => ({
  motion: { div: ({ children }: { children: ReactNode }) => <div>{children}</div> },
}));
jest.mock('@/components/ui/popover', () => ({
  Popover: ({ children }: { children: ReactNode }) => <>{children}</>,
  PopoverTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  PopoverContent: () => null,
}));
jest.mock('@/components/chat/provider/messages-handler-provider', () => ({
  useMessagesHandlerContext: () => ({
    chatSettings: mockSettings,
    updateChatSettings: jest.fn(),
    registerChatSettingsFlush: () => () => undefined,
    questionSending: false,
    ragScopeState: { status: 'ready', parentView: mockParent, scopedSettings: null },
    refreshRagScope: jest.fn(),
  }),
}));

function view(id: string, layout: ViewLayout, children: View[] = []): View {
  return { view_id: id, name: id, icon: null, layout, extra: { is_space: false }, children, is_private: false };
}

/** The settings of a chat under a page that holds the pages "notes" and "brief", a database and the chat itself. */
function chat(settings: Partial<ChatSettings>) {
  mockSettings = { name: 'Chat', rag_ids: [], metadata: {}, web_search_enabled: false, ...settings };
}

const page = (viewId: string, start?: number): ChatMention =>
  start === undefined ? { type: 'page', view_id: viewId } : { type: 'page', view_id: viewId, start, end: start + 5 };
const person = (personId: string, start: number): ChatMention => ({
  type: 'person',
  person_id: personId,
  start,
  end: start + 5,
});

/**
 * What the chip of the chat shows, and the words that describe it to a screen reader, while a
 * message with `mentions` is being written. The chip is named by what it shows, so that a voice
 * user can press it by saying that.
 */
function chipFor(mentions: ChatMention[] = []) {
  // The chip counts ids. Where they stand in the text is nothing to it.
  const { unmount } = render(
    <I18nextProvider i18n={i18n}>
      <RelatedViews message={{ content: '', mentions }} onRemoveMention={jest.fn()} />
    </I18nextProvider>
  );
  const chip = screen.getByTestId('chat-input-related-views');
  const text = chip.textContent ?? '';
  const description = document.getElementById(chip.getAttribute('aria-describedby') ?? '')?.textContent ?? '';

  expect(screen.getByRole('button', { name: text, description })).toBe(chip);
  unmount();
  return { text, description };
}

beforeAll(async () => {
  await i18n.init({ lng: 'en', resources: { en: { translation: en } } });
});

beforeEach(() => {
  mockParent = view('parent', ViewLayout.Document, [
    view('notes', ViewLayout.Document),
    view('brief', ViewLayout.Document),
    view('tasks', ViewLayout.Grid),
    view('chat', ViewLayout.AIChat),
  ]);
});

describe('the sources chip of a chat that reads chosen pages', () => {
  // Two pages of the picker and one source outside it.
  beforeEach(() => chat({ source_mode: 'selected', rag_ids: ['notes', 'brief', 'outside'] }));

  it('shows how many sources are saved', () => {
    expect(chipFor()).toEqual({ text: '3', description: '3 sources' });
  });

  it('adds the pages that the message mentions beside them', () => {
    expect(chipFor([page(PLAN, 0), page(ROADMAP, 6)])).toEqual({
      text: '3 + 2',
      description: '3 sources and 2 mentioned pages',
    });
  });

  it('does not count a mentioned page again that is a saved source already', () => {
    // One ticked in the picker, one saved from outside it, and one new page.
    expect(chipFor([page('notes', 0), page('outside', 6), page(PLAN, 12)])).toEqual({
      text: '3 + 1',
      description: '3 sources and 1 mentioned page',
    });
    expect(chipFor([page('brief', 0)]).text).toBe('3');
  });

  it('counts a page that the message carries like one in its text, and each page once', () => {
    expect(chipFor([page(PLAN, 0), page(PLAN, 6), page(ROADMAP)]).text).toBe('3 + 2');
  });

  it('never counts people', () => {
    expect(chipFor([person(ANNIE, 0), person(EVA, 6)])).toEqual({ text: '3', description: '3 sources' });
    expect(chipFor([person(ANNIE, 0), page(PLAN, 6)]).text).toBe('3 + 1');
  });

  it('says one source in the singular', () => {
    chat({ source_mode: 'selected', rag_ids: ['notes'] });

    expect(chipFor()).toEqual({ text: '1', description: '1 source' });
  });
});

describe('the sources chip of a chat that reads the pages beside it', () => {
  beforeEach(() => chat({ source_mode: 'inherited_parent', rag_ids: ['notes', 'brief', 'tasks'] }));

  it('shows how many there are, and adds the mentioned pages that are not among them', () => {
    expect(chipFor()).toEqual({ text: '3', description: '3 sources' });
    expect(chipFor([page('tasks', 0), page(PLAN, 6)])).toEqual({
      text: '3 + 1',
      description: '3 sources and 1 mentioned page',
    });
  });

  it('shows zero under a page that holds nothing to read', () => {
    mockParent = view('parent', ViewLayout.Document, [view('chat', ViewLayout.AIChat)]);
    chat({ source_mode: 'inherited_parent', rag_ids: [] });

    expect(chipFor()).toEqual({ text: '0', description: '0 sources' });
  });
});

describe('the sources chip of a chat that reads the whole workspace', () => {
  beforeEach(() => chat({ source_mode: 'workspace', full_workspace: true }));

  it('says "All", where it used to show zero', () => {
    expect(chipFor()).toEqual({ text: 'All', description: 'All workspace sources' });
  });

  it('adds every page that the message mentions', () => {
    expect(chipFor([page(PLAN, 0), page('notes', 6)])).toEqual({
      text: 'All + 2',
      description: 'All workspace sources and 2 mentioned pages',
    });
  });

  it('never counts people', () => {
    expect(chipFor([person(ANNIE, 0)]).text).toBe('All');
  });
});

describe('the sources chip of a chat that reads no sources', () => {
  beforeEach(() => chat({ source_mode: 'none' }));

  it('says "Off"', () => {
    expect(chipFor()).toEqual({ text: 'Off', description: 'No sources' });
  });

  it('adds the pages that the message mentions, which are all it reads', () => {
    expect(chipFor([page(PLAN, 0), page(ROADMAP)])).toEqual({
      text: 'Off + 2',
      description: 'No sources and 2 mentioned pages',
    });
  });
});

describe('the sources chip on a server without source modes', () => {
  it.each<[string, Partial<ChatSettings>, string, string]>([
    ['the whole workspace', { full_workspace: true, rag_ids: ['left-over'] }, 'All', 'All workspace sources'],
    ['chosen pages', { full_workspace: false, rag_ids: ['notes', 'outside'] }, '2', '2 sources'],
  ])('shows what a chat that reads %s is saved with', (_scope, settings, text, description) => {
    chat(settings);

    expect(chipFor()).toEqual({ text, description });
  });
});

it.each<ChatSourceMode | undefined>(['selected', undefined])(
  'shows zero until the settings of the chat are read (%s)',
  (mode) => {
    mockSettings = null;
    if (mode) chat({ source_mode: mode });

    expect(chipFor().text).toBe('0');
  }
);
