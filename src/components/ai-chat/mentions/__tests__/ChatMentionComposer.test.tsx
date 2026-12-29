// The box hears the text a browser types through `beforeinput`, which slate-react listens to only
// where the browser has `getTargetRanges`. jsdom lacks it, so this comes before slate-react loads.
import '@/components/database/components/property/formula/__tests__/before-input-support';

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef, type ReactNode, useState } from 'react';
import { Editor, Transforms } from 'slate';

import { MentionSearchRequest, MentionTargetKind } from '@/application/types';
import type { SerializedQuestion } from '@/components/chat/lib/mentions';
import type { ChatMentionComposerHandle, ChatMentionComposerProps } from '@/components/chat/types/composer';
import { clearMentionSearchCacheForTests } from '@/components/editor/components/panels/mention-panel/mentionSearchCache';
import * as selectionToolbarUtils from '@/components/editor/components/toolbar/selection-toolbar/utils';

import { createChatMentionStore } from '../chat-mention-store';
import { ChatMentionsContext } from '../chat-mentions-context';
import { ChatMentionComposer } from '../ChatMentionComposer';

import type { ChatComposerEditor } from '../composer-model';

const mockSearch = jest.fn();
const mockUpdatePageMention = jest.fn();
const mockEditors: ChatComposerEditor[] = [];

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/services/domains', () => ({
  WorkspaceService: {
    searchMentions: (...args: unknown[]) => mockSearch(...args),
    updatePageMention: (...args: unknown[]) => mockUpdatePageMention(...args),
  },
  // The store of the chat's pills, which nothing here asks to look a page up.
  ViewService: { getMultiple: jest.fn() },
}));
jest.mock('@/components/app/app.hooks', () => ({ useEventEmitterOptional: () => undefined }));
jest.mock('@/components/main/app.hooks', () => ({ useCurrentUserOptional: () => ({ uuid: 'me', uid: '1' }) }));
jest.mock('@/components/_shared/popover', () => ({
  Popover: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? <div data-testid='mention-panel'>{children}</div> : null,
  calculateOptimalOrigins: () => ({ transformOrigin: { vertical: 'top', horizontal: 'left' } }),
}));
jest.mock('../composer-model', () => {
  const actual = jest.requireActual('../composer-model');

  return {
    ...actual,
    withChatComposer: (...args: Parameters<typeof actual.withChatComposer>) => {
      const editor = actual.withChatComposer(...args);

      mockEditors.push(editor);
      return editor;
    },
  };
});

const PAGE = '11111111-1111-4111-8111-111111111111';
const PERSON = '22222222-2222-4222-8222-222222222222';
const EMPTY: SerializedQuestion = { content: '', mentions: [] };

const annie = {
  kind: 'person',
  object_id: PERSON,
  title: 'Annie Lee',
  subtitle: 'annie@example.com',
  mention: { type: 'person', person_id: PERSON, person_name: 'Annie Lee', page_id: 'chat' },
};
const plan = { kind: 'page', object_id: PAGE, title: 'Q3 Plan', mention: { type: 'page', page_id: PAGE } };

// The example of the wire contract.
const question: SerializedQuestion = {
  content: '@Q3 Plan what did @Annie Lee commit to?',
  mentions: [
    { type: 'page', view_id: PAGE, start: 0, end: 8 },
    { type: 'person', person_id: PERSON, start: 18, end: 28 },
  ],
};

const onChange = jest.fn<void, [SerializedQuestion]>();
const onSubmit = jest.fn<void, [SerializedQuestion]>();
const onFocus = jest.fn();
const onBlur = jest.fn();
let setValue: (value: SerializedQuestion) => void;

// What the AI chat knows of its reader. The box's own tests need nothing of it.
const mentionStore = createChatMentionStore({
  workspaceId: 'workspace',
  reader: 'member',
  readOutline: () => [],
  loadViewMeta: jest.fn(),
  getMentionUser: jest.fn(),
});

type ChatHarnessProps = Partial<ChatMentionComposerProps> & {
  initial?: SerializedQuestion;
  /** Whether the reader of the chat is a member or the owner. Unset, the box is drawn outside the AI chat. */
  member?: boolean;
};

/** Stands in for the chat's message box: it keeps what the composer reports and hands it back. */
function Chat({ initial = EMPTY, member, ...props }: ChatHarnessProps) {
  const [value, set] = useState(initial);
  const reader = { store: mentionStore, readerSeesContactDetails: member ?? false, ownerUid: undefined };

  setValue = set;
  return (
    <ChatMentionsContext.Provider value={member === undefined ? null : reader}>
      <ChatMentionComposer
        workspaceId='workspace'
        chatId='chat'
        capability={{ pages: true, people: true }}
        value={value}
        onChange={(next) => {
          onChange(next);
          set(next);
        }}
        onSubmit={onSubmit}
        refusals={[]}
        placeholder='Ask AppFlowy AI'
        readOnly={false}
        autoFocus
        onFocus={onFocus}
        onBlur={onBlur}
        handle={createRef()}
        {...props}
      />
    </ChatMentionsContext.Provider>
  );
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderBox(props: Parameters<typeof Chat>[0] = {}) {
  const view = render(<Chat {...props} />);
  const editor = mockEditors[mockEditors.length - 1];
  const editable = screen.getByTestId('chat-input-message');

  // The box takes the focus as it appears.
  await flush();
  return { ...view, editor, editable };
}

async function type(editor: ChatComposerEditor, text: string) {
  await act(async () => {
    editor.insertText(text);
  });
}

/**
 * Presses Space as a browser does: the box hears the key first, and the space is then typed unless
 * a handler prevented that.
 */
async function pressSpace(editor: ChatComposerEditor, editable: HTMLElement) {
  await act(async () => {
    if (fireEvent.keyDown(editable, { key: ' ', code: 'Space' })) editor.insertText(' ');
  });
}

/** An input method starts to write its text, as a Korean one does for each syllable. */
async function startComposing(editable: HTMLElement) {
  await act(async () => {
    fireEvent.compositionStart(editable);
    fireEvent.compositionUpdate(editable);
  });
}

async function endComposing(editable: HTMLElement) {
  await act(async () => {
    fireEvent.compositionEnd(editable);
  });
}

/**
 * Text that the browser types, as it reports it: `beforeinput`, which the box hears first, then
 * `input` unless that was cancelled. Slate takes a character the browser draws itself on `input`.
 */
async function browserTypes(editable: HTMLElement, data: string, init: Pick<InputEventInit, 'isComposing'> = {}) {
  const typed = { inputType: 'insertText', data, ...init };

  await act(async () => {
    const before = new InputEvent('beforeinput', { bubbles: true, cancelable: true, ...typed });

    if (editable.dispatchEvent(before)) fireEvent.input(editable, typed);
  });
}

function pills() {
  return screen.queryAllByTestId('chat-input-mention');
}

/** What an element reads as, without the zero-width characters Slate holds the caret's places with. */
function shownText(element: Element) {
  return (element.textContent ?? '').split(String.fromCharCode(0xfeff)).join('');
}

async function pick(name: RegExp) {
  const item = await screen.findByRole('button', { name });

  await act(async () => {
    fireEvent.mouseDown(item);
    fireEvent.click(item);
  });
  // A notification of a document's mention leaves after the insertion.
  await flush();
}

function lastChange() {
  return onChange.mock.calls[onChange.mock.calls.length - 1]?.[0];
}

beforeAll(() => {
  jest
    .spyOn(selectionToolbarUtils, 'getRangeRect')
    .mockReturnValue({ top: 10, left: 10, width: 1, height: 10 } as DOMRect);
  // jsdom has no `isContentEditable`, which Slate reads before it takes a key or the focus.
  Object.defineProperty(HTMLElement.prototype, 'isContentEditable', {
    configurable: true,
    get(this: HTMLElement) {
      return this.closest('[contenteditable]')?.getAttribute('contenteditable') === 'true';
    },
  });
});

// Keep the cost of loading the editor out of the first test that opens the menu.
beforeAll(async () => {
  await import('../ChatComposerMentionMenu');
}, 60_000);

afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'isContentEditable');
});

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  clearMentionSearchCacheForTests();
  mockEditors.length = 0;
  mockSearch.mockImplementation(async (_workspaceId: string, request: MentionSearchRequest) => ({
    sections: [
      ...(request.include?.includes(MentionTargetKind.Person)
        ? [{ kind: 'people', title: 'People', items: [annie] }]
        : []),
      ...(request.include?.includes(MentionTargetKind.Page) ? [{ kind: 'pages', title: 'Pages', items: [plan] }] : []),
    ],
  }));
});

afterEach(cleanup);

describe('the @ menu of the message box', () => {
  it('offers people and pages of the workspace, and nothing that notifies or creates', async () => {
    const { editor } = await renderBox();

    await type(editor, '@');

    expect(await screen.findByRole('button', { name: /Annie Lee/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Q3 Plan' })).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(document.querySelector('[data-option-key^="createPage:"]')).toBeNull();
    expect(mockSearch.mock.calls.length).toBeGreaterThan(0);
    for (const [workspaceId, request] of mockSearch.mock.calls) {
      expect(workspaceId).toBe('workspace');
      expect(request.include).toEqual([MentionTargetKind.Person, MentionTargetKind.Page, MentionTargetKind.Database]);
      expect(request.context).toEqual({ view_id: 'chat' });
    }
  });

  it.each([
    [{ pages: false, people: true }, [MentionTargetKind.Person], /Annie Lee/, 'Q3 Plan'],
    [{ pages: true, people: false }, [MentionTargetKind.Page, MentionTargetKind.Database], 'Q3 Plan', /Annie Lee/],
  ])('shows only the sections a chat with %j allows', async (capability, include, offered, withheld) => {
    const { editor } = await renderBox({ capability });

    await type(editor, '@');

    expect(await screen.findByRole('button', { name: offered })).toBeTruthy();
    expect(screen.queryByRole('button', { name: withheld })).toBeNull();
    for (const [, request] of mockSearch.mock.calls) expect(request.include).toEqual(include);
  });

  it('opens after a price on the same line, which a document reads as an equation', async () => {
    const { editor } = await renderBox();

    await type(editor, 'is $5 enough for ');
    await type(editor, '@');

    expect(await screen.findByTestId('mention-panel')).toBeTruthy();
  });

  it.each(['/', '+', '[['])(
    'opens no menu for "%s" as a document does, and still opens its own after it',
    async (trigger) => {
      const { editor } = await renderBox();

      for (const character of trigger) await type(editor, character);
      await flush();
      expect(screen.queryByTestId('mention-panel')).toBeNull();
      expect(mockSearch).not.toHaveBeenCalled();

      // A menu that opened unseen would keep this one closed.
      await type(editor, '@');
      expect(await screen.findByRole('button', { name: /Annie Lee/ })).toBeTruthy();
      expect(lastChange()).toEqual({ content: `${trigger}@`, mentions: [] });
    }
  );

  it('turns a picked person into a pill and notifies no one', async () => {
    const { editor } = await renderBox();

    await type(editor, '@');
    await type(editor, 'ann');
    await pick(/Annie Lee/);

    expect(pills().map(shownText)).toEqual(['@Annie Lee']);
    expect(pills()[0].getAttribute('data-mention-kind')).toBe('person');
    expect(screen.queryByTestId('mention-panel')).toBeNull();
    expect(lastChange()).toEqual({
      content: '@Annie Lee',
      mentions: [{ type: 'person', person_id: PERSON, start: 0, end: 10 }],
    });
    expect(mockUpdatePageMention).not.toHaveBeenCalled();
  });

  it('never writes the address of a person without a name into the question', async () => {
    // Cloud titles such a person by their address, and names them by it in the mention too.
    const address = 'annie.private@example.com';
    const nameless = {
      ...annie,
      title: address,
      subtitle: address,
      mention: { ...annie.mention, person_name: address },
    };

    mockSearch.mockResolvedValue({ sections: [{ kind: 'people', title: 'People', items: [nameless] }] });
    // A member's menu shows the address.
    const { editor } = await renderBox({ member: true });

    await type(editor, 'ask ');
    await type(editor, '@');
    await pick(new RegExp(address));

    // Every reader of the chat sees the question, guests included. The pill says what a sent question shows.
    expect(pills().map(shownText)).toEqual(['@signIn.anonymous']);
    expect(lastChange()).toEqual({
      content: 'ask @signIn.anonymous',
      mentions: [{ type: 'person', person_id: PERSON, start: 4, end: 21 }],
    });
  });

  it.each([
    ['a guest', false],
    ['a reader the app has not placed yet', undefined],
  ])('shows %s no e-mail address of anyone it lists', async (_reader, member) => {
    const address = 'eva.private@example.com';
    const nameless = { ...annie, object_id: 'eva', title: address, subtitle: address };

    mockSearch.mockResolvedValue({ sections: [{ kind: 'people', title: 'People', items: [annie, nameless] }] });
    const { editor } = await renderBox({ member });

    await type(editor, '@');
    const panel = await screen.findByTestId('mention-panel');

    expect(await screen.findByRole('button', { name: /Annie Lee/ })).toBeTruthy();
    // A person without a name is listed as a sent question shows them, and not by their address.
    expect(screen.getByRole('button', { name: /signIn\.anonymous/ })).toBeTruthy();
    expect(panel.textContent).not.toContain('@example.com');
    expect(panel.innerHTML).not.toContain('@example.com');
  });

  it('keeps address-like names out of the guest menu and the submitted question', async () => {
    const title = 'ANNIE@example.com';
    const item = { ...annie, title, mention: { ...annie.mention, person_name: title } };

    mockSearch.mockResolvedValue({ sections: [{ kind: 'people', title: 'People', items: [item] }] });
    const { editor } = await renderBox({ member: false });

    await type(editor, '@');
    await screen.findByRole('button', { name: /signIn\.anonymous/ });
    expect(screen.getByTestId('mention-panel').innerHTML).not.toContain('@example.com');
    await pick(/signIn\.anonymous/);
    expect(lastChange()).toEqual({
      content: '@signIn.anonymous',
      mentions: [{ type: 'person', person_id: PERSON, start: 0, end: 17 }],
    });
  });

  it("shows a member each person's e-mail address, as a document's menu does", async () => {
    const { editor } = await renderBox({ member: true });

    await type(editor, '@');

    expect((await screen.findByRole('button', { name: /Annie Lee/ })).textContent).toContain('annie@example.com');
  });

  it('reports the question as it is sent, with the range of each pill', async () => {
    const { editor } = await renderBox();

    await type(editor, '@');
    await pick(/Q3 Plan/);
    await type(editor, ' what did ');
    await type(editor, '@');
    await pick(/Annie Lee/);
    await type(editor, ' commit to?');

    expect(lastChange()).toEqual(question);
    expect(mockUpdatePageMention).not.toHaveBeenCalled();
  });
});

describe('the keys of the message box', () => {
  it('sends on Enter what the box holds, untrimmed, and breaks the line on Shift+Enter', async () => {
    const { editor, editable } = await renderBox();

    await type(editor, ' first');
    fireEvent.keyDown(editable, { key: 'Enter', shiftKey: true });
    await type(editor, 'second ');
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(editable, { key: 'Enter' });

    expect(onSubmit.mock.calls).toEqual([[{ content: ' first\nsecond ', mentions: [] }]]);
  });

  it('leaves the Enter that accepts text from an input method alone', async () => {
    const { editor, editable } = await renderBox();

    await type(editor, '港口几点开门');
    fireEvent.keyDown(editable, { key: 'Enter', isComposing: true });
    // Safari ends the composition before this key arrives.
    fireEvent.keyDown(editable, { key: 'Enter', keyCode: 229 });

    expect(onSubmit).not.toHaveBeenCalled();
    expect(lastChange()).toEqual({ content: '港口几点开门', mentions: [] });
  });

  it('closes a menu that has nothing to pick on Enter, and sends the text as typed', async () => {
    const { editor, editable } = await renderBox();

    mockSearch.mockResolvedValue({ sections: [] });
    await type(editor, 'mail ann');
    await type(editor, '@');
    await type(editor, 'example.com');
    expect(await screen.findByText('findAndReplace.noResult')).toBeTruthy();
    await act(async () => {
      fireEvent.keyDown(editable, { key: 'Enter' });
    });

    expect(screen.queryByTestId('mention-panel')).toBeNull();
    expect(onSubmit.mock.calls).toEqual([[{ content: 'mail ann@example.com', mentions: [] }]]);
  });

  it.each([
    ['lists something to pick', false],
    ['is still looking', true],
  ])('closes a menu that %s and has nothing highlighted, and sends with the same Enter', async (_state, looking) => {
    const { editor, editable } = await renderBox();

    if (looking) mockSearch.mockReturnValue(new Promise(() => undefined));
    await type(editor, 'ask ');
    await type(editor, '@');
    await type(editor, 'ann');
    if (looking) expect((await screen.findByTestId('mention-panel')).querySelector('[aria-busy="true"]')).toBeTruthy();
    else expect(await screen.findByRole('button', { name: /Annie Lee/ })).toBeTruthy();
    await act(async () => {
      fireEvent.keyDown(editable, { key: 'Enter' });
    });

    expect(screen.queryByTestId('mention-panel')).toBeNull();
    expect(pills()).toHaveLength(0);
    expect(onSubmit.mock.calls).toEqual([[{ content: 'ask @ann', mentions: [] }]]);
  });

  it.each([false, true])('breaks the line with Shift+Enter and closes the menu (highlighted: %s)', async (highlight) => {
    const { editor, editable } = await renderBox();

    await type(editor, '@');
    await type(editor, 'ann');
    const item = await screen.findByRole('button', { name: /Annie Lee/ });

    if (highlight) {
      Object.defineProperty(item, 'scrollIntoView', { value: jest.fn() });
      await act(async () => {
        fireEvent.keyDown(editable, { key: 'ArrowDown' });
      });
      expect(item.getAttribute('data-selected')).toBe('true');
      await act(async () => {
        fireEvent.keyDown(editable, { key: 'Enter', shiftKey: true, keyCode: 229 });
      });
      expect(item.getAttribute('data-selected')).toBe('true');
      expect(lastChange()).toEqual({ content: '@ann', mentions: [] });
    }

    await act(async () => {
      fireEvent.keyDown(editable, { key: 'Enter', shiftKey: true });
    });

    expect(screen.queryByTestId('mention-panel')).toBeNull();
    expect(pills()).toHaveLength(0);
    expect(lastChange()).toEqual({ content: '@ann\n', mentions: [] });
    // The next words go on the new line, as text.
    await type(editor, 'next');
    await flush();
    expect(screen.queryByTestId('mention-panel')).toBeNull();
    expect(lastChange()).toEqual({ content: '@ann\nnext', mentions: [] });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('inserts the highlighted item on Enter and does not send', async () => {
    const { editor, editable } = await renderBox();

    await type(editor, '@');
    const item = await screen.findByRole('button', { name: /Annie Lee/ });

    Object.defineProperty(item, 'scrollIntoView', { value: jest.fn() });
    await act(async () => {
      fireEvent.keyDown(editable, { key: 'ArrowDown' });
    });
    expect(item.getAttribute('data-selected')).toBe('true');
    // An input method's Enter is not the menu's either.
    await act(async () => {
      fireEvent.keyDown(editable, { key: 'Enter', keyCode: 229 });
    });
    expect(pills()).toHaveLength(0);
    await act(async () => {
      fireEvent.keyDown(editable, { key: 'Enter' });
    });

    expect(pills()).toHaveLength(1);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(mockUpdatePageMention).not.toHaveBeenCalled();
  });

  it.each([
    ['nothing', false],
    ['an item', true],
  ])('closes the menu on Space with %s highlighted, and types the space', async (_highlighted, highlight) => {
    const { editor, editable } = await renderBox();

    await type(editor, 'ask ');
    await type(editor, '@');
    await type(editor, 'ann');
    const item = await screen.findByRole('button', { name: /Annie Lee/ });

    if (highlight) {
      Object.defineProperty(item, 'scrollIntoView', { value: jest.fn() });
      await act(async () => {
        fireEvent.keyDown(editable, { key: 'ArrowDown' });
      });
      expect(item.getAttribute('data-selected')).toBe('true');
    }

    await pressSpace(editor, editable);

    // Nothing is picked or sent: the '@' and what was typed after it stay as text, and so does what follows.
    expect(screen.queryByTestId('mention-panel')).toBeNull();
    expect(shownText(editable)).toBe('ask @ann ');
    expect(lastChange()).toEqual({ content: 'ask @ann ', mentions: [] });
    await type(editor, 'lee');
    await flush();
    expect(screen.queryByTestId('mention-panel')).toBeNull();
    expect(pills()).toHaveLength(0);
    expect(lastChange()).toEqual({ content: 'ask @ann lee', mentions: [] });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it.each([
    ['Ctrl', { ctrlKey: true }, ''],
    ['Cmd', { metaKey: true }, ''],
    // Option+Space on a Mac types a no-break space.
    ['Alt', { altKey: true }, '\u00a0'],
  ])('keeps the menu open on %s+Space', async (_modifier, modifier, typed) => {
    const { editor, editable } = await renderBox();

    await type(editor, '@');
    await type(editor, 'ann');
    expect(await screen.findByRole('button', { name: /Annie Lee/ })).toBeTruthy();
    await act(async () => {
      fireEvent.keyDown(editable, { key: ' ', code: 'Space', ...modifier });
    });
    if (typed) await browserTypes(editable, typed);
    await flush();

    expect(screen.getByRole('button', { name: /Annie Lee/ })).toBeTruthy();
    expect(lastChange()).toEqual({ content: `@ann${typed}`, mentions: [] });
  });

  it("keeps the menu open on the Space that picks an input method's candidate", async () => {
    const { editor, editable } = await renderBox();

    await type(editor, '@');
    expect(await screen.findByRole('button', { name: /Annie Lee/ })).toBeTruthy();
    await act(async () => {
      fireEvent.keyDown(editable, { key: ' ', code: 'Space', isComposing: true });
    });
    // An input method that takes the key before its text has started.
    await act(async () => {
      fireEvent.keyDown(editable, { key: ' ', code: 'Space', keyCode: 229 });
    });
    // The candidate the input method types, which the menu goes on looking for.
    await browserTypes(editable, '安妮');
    await flush();

    expect(screen.getByTestId('mention-panel')).toBeTruthy();
    expect(lastChange()).toEqual({ content: '@安妮', mentions: [] });
  });

  it.each([
    // Chrome sends the key while the syllable is still being written, and ends the syllable after it.
    ['Chrome on macOS', { key: ' ', isComposing: true }, 'after'],
    ['Chrome on Windows', { key: 'Process', isComposing: true }, 'after'],
    // Safari ends the syllable before it sends the key.
    ['Safari', { key: ' ', isComposing: false }, 'before'],
  ])(
    'closes the menu on the space that a Korean input method types as Space ends a syllable, in %s',
    async (_browser, key, syllableEnds) => {
      const { editor, editable } = await renderBox();

      await type(editor, '@');
      expect(await screen.findByRole('button', { name: /Annie Lee/ })).toBeTruthy();
      await startComposing(editable);
      await type(editor, '민수');
      if (syllableEnds === 'before') await endComposing(editable);
      // The input method takes the key, so the key does not say that it is a Space.
      await act(async () => {
        fireEvent.keyDown(editable, { code: 'Space', keyCode: 229, ...key });
      });
      if (syllableEnds === 'after') await endComposing(editable);
      // The same key then types a space.
      await browserTypes(editable, ' ');

      expect(screen.queryByTestId('mention-panel')).toBeNull();
      expect(lastChange()).toEqual({ content: '@민수 ', mentions: [] });
      // What follows is text, with no menu.
      await type(editor, '오늘');
      await flush();
      expect(screen.queryByTestId('mention-panel')).toBeNull();
      expect(shownText(editable)).toBe('@민수 오늘');
      expect(lastChange()).toEqual({ content: '@민수 오늘', mentions: [] });
      expect(onSubmit).not.toHaveBeenCalled();
    }
  );

  it('closes the menu on the full-width space that a Chinese or Japanese input method types for Space', async () => {
    const { editor, editable } = await renderBox();

    await type(editor, '@');
    await type(editor, '田中');
    expect(await screen.findByTestId('mention-panel')).toBeTruthy();
    await act(async () => {
      fireEvent.keyDown(editable, { key: 'Process', code: 'Space', keyCode: 229 });
    });
    await browserTypes(editable, '\u3000');

    expect(screen.queryByTestId('mention-panel')).toBeNull();
    expect(lastChange()).toEqual({ content: '@田中\u3000', mentions: [] });
  });

  it.each([
    ['that the browser marks as part of the text being written', false, { isComposing: true }],
    ['that comes while the input method is still writing', true, {}],
  ])('keeps the menu open on a space %s', async (_space, composing, init) => {
    const { editor, editable } = await renderBox();

    await type(editor, '@');
    expect(await screen.findByRole('button', { name: /Annie Lee/ })).toBeTruthy();
    if (composing) await startComposing(editable);
    await browserTypes(editable, ' ', init);
    await flush();

    expect(screen.getByTestId('mention-panel')).toBeTruthy();
  });

  it('opens a new menu for an @ typed after a Space', async () => {
    const { editor, editable } = await renderBox();

    await type(editor, '@');
    await type(editor, 'ann');
    expect(await screen.findByRole('button', { name: /Annie Lee/ })).toBeTruthy();
    await pressSpace(editor, editable);
    expect(screen.queryByTestId('mention-panel')).toBeNull();

    await type(editor, '@');
    await pick(/Annie Lee/);

    expect(pills().map(shownText)).toEqual(['@Annie Lee']);
    expect(lastChange()).toEqual({
      content: '@ann @Annie Lee',
      mentions: [{ type: 'person', person_id: PERSON, start: 5, end: 15 }],
    });
  });

  it('undoes and redoes with the app shortcuts', async () => {
    const { editor, editable } = await renderBox();

    await type(editor, 'draft');
    await act(async () => {
      fireEvent.keyDown(editable, { key: 'z', keyCode: 90, which: 90, ctrlKey: true });
    });
    expect(lastChange()).toEqual(EMPTY);
    await act(async () => {
      fireEvent.keyDown(editable, { key: 'z', keyCode: 90, which: 90, ctrlKey: true, shiftKey: true });
    });
    expect(lastChange()).toEqual({ content: 'draft', mentions: [] });
  });
});

describe('what the chat puts in the message box', () => {
  it('is shown with its pills, and replaced without being reported back', async () => {
    const { editable } = await renderBox({ initial: question });

    expect(shownText(editable)).toBe('Q3 Plan what did @Annie Lee commit to?');
    expect(pills()[0].querySelector('.mention-inline.underline .mention-icon')).not.toBeNull();
    expect(pills()[1].querySelector('.mention-person')?.textContent).toBe('@Annie Lee');
    expect(pills()).toHaveLength(2);
    await act(async () => setValue({ content: 'a prompt', mentions: [] }));
    expect(shownText(editable)).toBe('a prompt');
    await act(async () => setValue(EMPTY));
    await flush();

    expect(shownText(editable)).toBe('');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('continues after it at the caret', async () => {
    const { editor } = await renderBox();

    await act(async () => setValue({ content: 'given back', mentions: [] }));
    await type(editor, '!');

    expect(lastChange()).toEqual({ content: 'given back!', mentions: [] });
  });

  it('closes a menu that was open for the text it replaces', async () => {
    const { editor } = await renderBox({ initial: { content: 'ask', mentions: [] } });

    await type(editor, ' ');
    await type(editor, '@');
    expect(await screen.findByTestId('mention-panel')).toBeTruthy();
    // A question that comes back is longer than what was typed since, so the caret stays behind the '@'.
    await act(async () => setValue({ content: 'the question that came back\nask @', mentions: [] }));
    await flush();

    expect(screen.queryByTestId('mention-panel')).toBeNull();
    await type(editor, '@');
    expect(await screen.findByRole('button', { name: /Annie Lee/ })).toBeTruthy();
    expect(lastChange()).toEqual({ content: 'the question that came back\nask @@', mentions: [] });
  });

  it('tells the chat when it holds the value in another form', async () => {
    await renderBox({
      initial: { content: 'one\r\ntwo', mentions: [{ type: 'page', view_id: PAGE, start: 0, end: 3 }] },
    });

    expect(onChange.mock.calls).toEqual([[{ content: 'one\ntwo', mentions: [] }]]);
  });

  it('draws its placeholder beside an empty box only, and never as text', async () => {
    const { editor, editable } = await renderBox();

    expect(editable.getAttribute('data-placeholder')).toBe('Ask AppFlowy AI');
    expect(editable.getAttribute('aria-label')).toBe('Ask AppFlowy AI');
    expect(editable.className).toContain('before:content-');
    expect(shownText(editable)).toBe('');
    await type(editor, 'x');
    expect(editable.className).not.toContain('before:content-');
  });

  it.each([
    ['takes typing', false],
    ['shows a question that waits for its sources, and takes no typing', true],
  ])('is a text box named by its placeholder while it %s', async (_state, readOnly) => {
    const { editable } = await renderBox({ initial: question, readOnly, autoFocus: false });

    // As the plain box is: a read-only text area stays a text box, with its name.
    expect(screen.getByRole('textbox', { name: 'Ask AppFlowy AI' })).toBe(editable);
    expect(editable.getAttribute('aria-multiline')).toBe('true');
    expect(editable.getAttribute('aria-readonly')).toBe(readOnly ? 'true' : null);
  });

  it('does not let a pill be dragged, which would leave its text without what it names', async () => {
    await renderBox({ initial: question });
    const drag = new Event('dragstart', { bubbles: true, cancelable: true });

    act(() => {
      pills()[0].dispatchEvent(drag);
    });

    expect(drag.defaultPrevented).toBe(true);
    expect(lastChange()).toBeUndefined();
  });

  it('marks the pills of a refused page with the reason', async () => {
    await renderBox({
      initial: question,
      refusals: [{ target: { type: 'page', view_id: PAGE }, reason: 'not_shared' }],
    });
    const [page, person] = pills();

    expect(page.getAttribute('data-refused')).toBe('not_shared');
    expect(page.getAttribute('title')).toBe('chat.mentions.refused.notShared');
    expect(person.hasAttribute('data-refused')).toBe(false);
    expect(person.hasAttribute('title')).toBe(false);
  });
});

describe('the focus of the message box', () => {
  it('is taken as the box appears, with the caret after its text', async () => {
    const { editor, editable } = await renderBox({ initial: { content: 'typed before', mentions: [] } });

    expect(document.activeElement).toBe(editable);
    expect(onFocus).toHaveBeenCalled();
    expect(editor.selection?.anchor).toEqual(Editor.end(editor, []));
  });

  it('is left where it is when the box is not asked to take it', async () => {
    const { editable } = await renderBox({ autoFocus: false });

    expect(document.activeElement).not.toBe(editable);
  });

  it('is given by the chat, once the box takes typing again', async () => {
    const handle = createRef<ChatMentionComposerHandle>();
    const { editable, rerender } = await renderBox({ autoFocus: false, readOnly: true, handle });

    expect(editable.getAttribute('contenteditable')).toBe('false');
    act(() => handle.current?.focus());
    expect(document.activeElement).not.toBe(editable);
    rerender(<Chat autoFocus={false} readOnly={false} handle={handle} />);
    await flush();

    expect(document.activeElement).toBe(editable);
  });

  it('keeps the caret where the reader left it', async () => {
    const handle = createRef<ChatMentionComposerHandle>();
    const { editor, editable } = await renderBox({ initial: { content: 'one two', mentions: [] }, handle });
    const middle = { path: [0, 0], offset: 3 };

    await act(async () => {
      Transforms.select(editor, middle);
    });
    act(() => editable.blur());
    expect(onBlur).toHaveBeenCalled();
    act(() => handle.current?.focus());
    await flush();

    expect(document.activeElement).toBe(editable);
    expect(editor.selection?.anchor).toEqual(middle);
  });
});
