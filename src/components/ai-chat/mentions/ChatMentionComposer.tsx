import {
  createContext,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useTranslation } from 'react-i18next';
import { createEditor, Editor, Transforms } from 'slate';
import { HistoryEditor, withHistory } from 'slate-history';
import {
  Editable,
  ReactEditor,
  type RenderElementProps,
  Slate,
  useFocused,
  useSelected,
  useSlateStatic,
  withReact,
} from 'slate-react';

import { WorkspaceService } from '@/application/services/domains';
import type { MentionSearchContext, SearchMentions } from '@/application/types';
import { useLatest } from '@/components/_shared/hooks/useLatest';
import { useEventEmitterOptional } from '@/components/app/app.hooks';
import { CHAT_MENTION_REFUSAL_TEXT, chatMentionRefusalReason } from '@/components/chat/lib/mention-refusals';
import { sameQuestion } from '@/components/chat/lib/question-draft';
import { CHAT_INPUT_TEST_ID, type ChatMentionComposerProps } from '@/components/chat/types/composer';
import type { ChatMentionRefusal } from '@/components/chat/types/mention';
import {
  MentionPageIcon,
  pageMentionClassName,
  PageMentionLabel,
  PersonMentionLabel,
} from '@/components/editor/components/leaf/mention/MentionLabel';
import { usePanelContext } from '@/components/editor/components/panels/Panels.hooks';
import { PanelProvider, PanelType } from '@/components/editor/components/panels/PanelsContext';
import { EditorContextProvider } from '@/components/editor/EditorContext';
import { cn } from '@/lib/utils';
import { createHotkey, HOT_KEY_NAME, isMac } from '@/utils/hotkeys';

import { ChatMentionsContext } from './chat-mentions-context';
import { ComposerMentionMenu } from './composer-menu';
import {
  type ChatComposerEditor,
  type ComposerFallbackLabels,
  type ComposerPill,
  composerPill,
  composerPillTarget,
  composerQuestion,
  composerValue,
  replaceComposerValue,
  withChatComposer,
} from './composer-model';

// Typing opens the @ menu alone. Without this list it would open every panel, the slash menu included.
const COMPOSER_PANELS = [PanelType.Mention];
const NO_REFUSALS: readonly ChatMentionRefusal[] = [];

const isUndoHotkey = createHotkey(HOT_KEY_NAME.UNDO);
const isRedoHotkey = createHotkey(HOT_KEY_NAME.REDO);

/** The mentions the server refused, for the pills that name them. */
const RefusalsContext = createContext(NO_REFUSALS);

/** Whether the open @ menu has a highlighted item, which Enter then inserts. */
function menuHasHighlight() {
  return Boolean(document.querySelector('[data-testid="mention-panel"] [data-option-index][data-selected="true"]'));
}

/**
 * A key that an input method takes for itself. Safari sends the Enter that accepts its text only
 * after that text has ended, which leaves the key code to tell.
 */
function isInputMethodKey(event: KeyboardEvent) {
  return event.isComposing || event.keyCode === 229;
}

/** A Space that types a space. With Ctrl, Cmd or Alt it is a shortcut, or types another character. */
function isPlainSpace(event: KeyboardEvent) {
  return event.key === ' ' && !event.ctrlKey && !event.metaKey && !event.altKey;
}

/**
 * Text of spaces alone, as Space types it: the ASCII space, or the full-width space of a Chinese or
 * Japanese input method. Option+Space on a Mac types a no-break space, another character.
 */
const TYPED_SPACES = /^[ \u3000]+$/;

function stopDrag(event: ReactDragEvent) {
  event.preventDefault();
  event.stopPropagation();
}

// Drafts keep their picked text and follow the icon known to this reader without requesting the page.
function DraftPageIcon({ viewId }: { viewId: string }) {
  const store = useContext(ChatMentionsContext)?.store;
  const subscribe = useCallback(
    (listener: () => void) => store?.watchCachedPage(viewId, listener) ?? (() => undefined),
    [store, viewId]
  );
  const read = useCallback(() => store?.pageState(viewId), [store, viewId]);
  const page = useSyncExternalStore(subscribe, read);

  return <MentionPageIcon view={page?.status === 'available' ? page.view : undefined} />;
}

function ComposerMention({ attributes, children, element, pill }: RenderElementProps & { pill: ComposerPill }) {
  const { t } = useTranslation();
  const editor = useSlateStatic();
  const store = useContext(ChatMentionsContext)?.store;
  const { pendingDatabaseId, label: title } = pill;
  const tabId = pill.kind === 'page' ? pill.viewId : undefined;

  // Search can finish before the outline. Follow only this unresolved pick, without
  // changing the selection or adding an undo step. Undo can also bring a pick back.
  useLayoutEffect(() => {
    if (!store || !tabId || !pendingDatabaseId || !HistoryEditor.isHistoryEditor(editor)) return;
    const resolve = () => {
      const viewId = store.resolvePageId(tabId, title, pendingDatabaseId);

      if (viewId === tabId) return;
      HistoryEditor.withoutSaving(editor, () => {
        Transforms.setNodes(
          editor,
          { data: { kind: 'page', viewId, label: title } },
          { at: [], match: (node) => node === element, voids: true }
        );
      });
    };

    resolve();
    return store.watchOutline(resolve);
  }, [editor, element, pendingDatabaseId, store, tabId, title]);

  const selected = useSelected();
  const focused = useFocused();
  const reason = chatMentionRefusalReason(useContext(RefusalsContext), composerPillTarget(pill));
  const label = pill.kind === 'page' ? (
    <span className={pageMentionClassName}>
      <PageMentionLabel icon={<DraftPageIcon viewId={pill.viewId} />}>{pill.label}</PageMentionLabel>
    </span>
  ) : (
    <span className='mention-person'>
      <PersonMentionLabel tone={reason ? 'fill' : 'surface'}>{pill.label}</PersonMentionLabel>
    </span>
  );

  return (
    <span
      {...attributes}
      contentEditable={false}
      data-testid='chat-input-mention'
      data-mention-kind={pill.kind}
      data-refused={reason}
      title={reason && t(CHAT_MENTION_REFUSAL_TEXT[reason])}
      // A pill that is dragged would arrive as its text, and no longer say whom or what it names.
      onDragStart={stopDrag}
      className={cn(
        'mx-px inline-block max-w-[240px] truncate rounded-100 align-bottom text-text-primary',
        reason && 'bg-fill-warning-light ring-1 ring-border-warning-thick',
        selected && focused && 'ring-1 ring-border-theme-thick'
      )}
    >
      {/* Keeps Chromium from ending an input method's text as the caret leaves the pill. */}
      <span contentEditable={false}>
        {/* macOS input methods need the caret's place before the label, the others after it (Slate issues 3490 and 5360). */}
        {isMac() ? (
          <>
            {children}
            {label}
          </>
        ) : (
          <>
            {label}
            {children}
          </>
        )}
      </span>
    </span>
  );
}

function renderElement(props: RenderElementProps) {
  const pill = composerPill(props.element);

  return pill ? <ComposerMention {...props} pill={pill} /> : <div {...props.attributes}>{props.children}</div>;
}

type ComposerBoxProps = Omit<ChatMentionComposerProps, 'workspaceId' | 'chatId'> & {
  editor: ChatComposerEditor;
  /** Set to what runs after each change of the editor. */
  changeRef: MutableRefObject<(() => void) | undefined>;
};

function ComposerBox({
  editor,
  changeRef,
  capability,
  value,
  onChange,
  onSubmit,
  refusals,
  placeholder,
  readOnly,
  autoFocus,
  onFocus,
  onBlur,
  handle,
}: ComposerBoxProps) {
  const { activePanel, closePanel } = usePanelContext();
  const activePanelRef = useLatest(activePanel);
  const [empty, setEmpty] = useState(value.content === '');
  // What the chat and the box both know the box to hold.
  const knownRef = useRef(value);
  const readOnlyRef = useRef(readOnly);
  const focusWhenEditableRef = useRef(false);

  const reportChange = useCallback(() => {
    const next = composerQuestion(editor.children);

    setEmpty(next.content === '');
    // A change of the caret alone, or the box showing what the chat gave it.
    if (sameQuestion(next, knownRef.current)) return;
    knownRef.current = next;
    onChange(next);
  }, [editor, onChange]);

  changeRef.current = reportChange;

  // The source picker can lock an unchanged draft while its @ menu is open.
  useLayoutEffect(() => {
    if (readOnly && activePanel !== undefined) closePanel();
  }, [activePanel, closePanel, readOnly]);

  // The chat changed what the box holds: a question came back, a prompt was chosen, a question was sent.
  useLayoutEffect(() => {
    if (sameQuestion(value, knownRef.current)) return;
    knownRef.current = value;
    // An open @ menu follows the text after its '@', which is about to go.
    closePanel();
    replaceComposerValue(editor, value);
  }, [closePanel, editor, value]);

  const focusBox = useCallback(() => {
    const element = ReactEditor.toDOMNode(editor, editor);
    const placed = editor.selection !== null;

    // Slate goes on counting the box as focused when the focus left it while it took no typing,
    // and would then not give it back.
    if (element.ownerDocument.activeElement !== element) ReactEditor.blur(editor);
    ReactEditor.focus(editor);
    // A box that had no caret yet gets it after its text.
    if (!placed) Transforms.select(editor, Editor.end(editor, []));
  }, [editor]);

  useImperativeHandle(
    handle,
    () => ({
      focus() {
        // A box that takes no typing cannot take the focus either. It takes it once it can.
        if (readOnlyRef.current) focusWhenEditableRef.current = true;
        else focusBox();
      },
    }),
    [focusBox]
  );

  useEffect(() => {
    readOnlyRef.current = readOnly;
    if (readOnly) {
      // A box that takes no typing cannot hold the focus, and a browser may take it without a word.
      if (ReactEditor.isFocused(editor)) {
        ReactEditor.blur(editor);
        onBlur();
      }

      return;
    }

    if (!focusWhenEditableRef.current) return;
    focusWhenEditableRef.current = false;
    focusBox();
    // `onBlur` is read as the box stops taking typing, not when the chat renders again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, focusBox, readOnly]);

  useEffect(() => {
    // The box may show its value in another form than it was given in: line breaks of another
    // system, or mentions that do not fit the text. The chat is told what the box holds.
    reportChange();
    if (autoFocus && !readOnlyRef.current) focusBox();
    // Only as the box appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The menu's native listener sees Enter before Slate and would pick its highlighted item.
  // Leave an input method's Enter to it. In chat, Shift+Enter always breaks the line.
  const handleKeyDownCapture = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key !== 'Enter') return;
      if (isInputMethodKey(event.nativeEvent)) {
        event.stopPropagation();
        return;
      }

      if (event.shiftKey && activePanel === PanelType.Mention && !readOnly) {
        event.stopPropagation();
        event.preventDefault();
        closePanel();
        editor.insertSoftBreak();
      }
    },
    [activePanel, closePanel, editor, readOnly]
  );

  // Returns whether the key was handled here. Slate handles the keys that return false.
  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>): boolean => {
      const key = event.nativeEvent;

      // A key that an input method takes is left to it: its Enter accepts its text, and its Space
      // picks a candidate in many Chinese and Japanese input methods. Neither sends nor closes the
      // @ menu. A space that such a key types closes the menu (`handleDOMBeforeInput`).
      if (isInputMethodKey(key)) return true;
      const enter = key.key === 'Enter';

      if (activePanel !== undefined) {
        // A space ends what was typed after the '@': the menu closes, and the space is typed as any
        // space is. The '@' and that text stay as text, and the next '@' opens a new menu.
        if (isPlainSpace(key)) {
          closePanel();
          return false;
        }

        // The @ menu owns Escape and the arrows while it is open, and Enter while an item is
        // highlighted in it, which Enter then picks.
        if (!enter || menuHasHighlight()) return true;
        // With nothing highlighted, the same Enter closes the menu and does what it does without
        // one, as Enter does in a database Text cell: here it sends the question.
        closePanel();
      } else if (event.defaultPrevented) {
        // The menu has just inserted its highlighted item with this key.
        return true;
      }

      // The app's hotkeys, not Slate's, which read the platform from the user agent and can disagree.
      if (isUndoHotkey(key) || isRedoHotkey(key)) {
        event.preventDefault();
        if (isRedoHotkey(key)) HistoryEditor.redo(editor);
        else HistoryEditor.undo(editor);
        return true;
      }

      if (!enter) return false;
      event.preventDefault();
      if (key.shiftKey) editor.insertSoftBreak();
      else onSubmit(composerQuestion(editor.children));
      return true;
    },
    [activePanel, closePanel, editor, onSubmit]
  );

  // A space that is typed closes the @ menu as a plain Space does, also when an input method took
  // the key, which `handleKeyDown` leaves alone: a Korean one ends a syllable with Space, and that
  // key types a space too. A space typed while the input method still writes belongs to its text,
  // and the Space that picks a Chinese or Japanese candidate types the candidate. Slate types the
  // space after this. Kept stable: Slate attaches its `beforeinput` listener again, and drops a
  // pending selection update, whenever this changes.
  const handleDOMBeforeInput = useCallback(
    (event: InputEvent) => {
      if (activePanelRef.current === undefined || event.inputType !== 'insertText') return;
      if (event.isComposing || ReactEditor.isComposing(editor)) return;
      if (TYPED_SPACES.test(event.data ?? '')) closePanel();
    },
    [activePanelRef, closePanel, editor]
  );

  return (
    <RefusalsContext.Provider value={refusals}>
      {/* Slate passes the focus on only while the box takes typing. The chat hears of it either way. */}
      <div onFocus={() => onFocus()} onBlur={() => onBlur()}>
        <Editable
          data-testid={CHAT_INPUT_TEST_ID}
          // Slate drops the role of a box that takes no typing, and with it the name. The text area
          // that stands in for this box stays a text box when it is read-only, and so does this one.
          role='textbox'
          aria-multiline
          aria-readonly={readOnly || undefined}
          aria-label={placeholder}
          aria-placeholder={placeholder}
          // The placeholder is drawn with CSS, so it is never part of the text of the box.
          data-placeholder={placeholder}
          readOnly={readOnly}
          className={cn(
            'relative max-h-[200px] min-h-[32px] w-full overflow-y-auto break-words px-1.5 py-1 text-sm text-foreground caret-primary outline-none',
            // The empty alternative text keeps the drawn placeholder out of what is read as the content.
            empty &&
              "before:pointer-events-none before:absolute before:left-1.5 before:top-1 before:text-placeholder before:content-[attr(data-placeholder)_/_'']"
          )}
          renderElement={renderElement}
          onKeyDownCapture={handleKeyDownCapture}
          onKeyDown={handleKeyDown}
          onDOMBeforeInput={handleDOMBeforeInput}
        />
      </div>
      {!readOnly && activePanel === PanelType.Mention && (
        <ComposerMentionMenu pages={capability.pages} people={capability.people} />
      )}
    </RefusalsContext.Provider>
  );
}

/**
 * The AI chat's message box with the document's @ menu for People and Pages. The chat owns what
 * the box holds (`ChatMentionComposerProps`): this draws it as text with a pill for each mention,
 * and reports each change as the question that would be sent.
 */
export function ChatMentionComposer({ workspaceId, chatId, ...box }: ChatMentionComposerProps) {
  const { t } = useTranslation();
  const eventEmitter = useEventEmitterOptional();
  const store = useLatest(useContext(ChatMentionsContext)?.store);
  const fallbackLabels = useLatest<ComposerFallbackLabels>({
    untitled: t('menuAppHeader.defaultNewPageName'),
    anonymous: t('signIn.anonymous'),
  });
  const [editor] = useState(() =>
    withChatComposer(withReact(withHistory(createEditor())), {
      fallbackLabels: () => fallbackLabels.current,
      resolvePageId: (id, title, databaseId) => store.current?.resolvePageId(id, title, databaseId) ?? id,
    })
  );
  const [initialValue] = useState(() => composerValue(box.value));
  const changeRef = useRef<() => void>();
  const searchMentions = useCallback<SearchMentions>(
    (request, options) => WorkspaceService.searchMentions(workspaceId, request, options),
    [workspaceId]
  );
  // People are ranked for the chat's own page, as they are for the document a mention is typed in.
  const mentionContext = useMemo<MentionSearchContext>(() => ({ view_id: chatId }), [chatId]);

  return (
    // What the @ menu reads from a document's editor. It gets no way to create a page, and no
    // reminders: the box holds people and pages only.
    <EditorContextProvider
      workspaceId={workspaceId}
      viewId={chatId}
      readOnly={box.readOnly}
      searchMentions={searchMentions}
      mentionContext={mentionContext}
      enableReminderMentions={false}
      eventEmitter={eventEmitter}
    >
      <Slate editor={editor} initialValue={initialValue} onChange={() => changeRef.current?.()}>
        {/* A chat question has no equations: a price like "$5" must not keep "@" from opening the menu. */}
        <PanelProvider editor={editor} triggers={COMPOSER_PANELS} inlineEquations={false}>
          <ComposerBox {...box} editor={editor} changeRef={changeRef} />
        </PanelProvider>
      </Slate>
    </EditorContextProvider>
  );
}

export default ChatMentionComposer;
