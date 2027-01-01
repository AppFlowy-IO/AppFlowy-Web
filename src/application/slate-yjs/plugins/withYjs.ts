import { Descendant, Editor, Element, Node, Operation, Range, Text, Transforms } from 'slate';

import type { FirstBodyOwner } from '@/application/row-document/first-body-owner';
import { translateYEvents } from '@/application/slate-yjs/utils/applyToSlate';
import { applyToYjs } from '@/application/slate-yjs/utils/applyToYjs';
import { yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import { promoteLegacyText } from '@/application/slate-yjs/utils/promoteLegacyText';
import { ensureValidSelection, isValidSelection } from '@/application/slate-yjs/utils/transformSelection';
import { BlockData, BlockType, CollabOrigin, YjsEditorKey, YSharedRoot } from '@/application/types';

import type { Doc, Transaction, YEvent } from 'yjs';

type LocalChange = {
  op: Operation;
  slateContent: Descendant[];
};

export interface YjsEditor extends Editor {
  readOnly: boolean;
  firstBody?: FirstBodyOwner;
  isYjsEditor: (value: unknown) => value is YjsEditor;
  connect: () => void;
  disconnect: () => void;
  activateFirstBody: (doc: Doc) => void;
  sharedRoot: YSharedRoot;
  applyRemoteEvents: (events: Array<YEvent>, transaction: Transaction) => void;
  flushLocalChanges: (origin?: unknown) => void;
  storeLocalChange: (op: Operation) => void;
  interceptLocalChange: boolean;
  uploadFile?: (file: File) => Promise<string>;
}

const connectSet = new WeakSet<YjsEditor>();

const localChanges = new WeakMap<YjsEditor, LocalChange[]>();

// eslint-disable-next-line @typescript-eslint/no-redeclare
export const YjsEditor = {
  isYjsEditor(value: unknown): value is YjsEditor {
    return (
      Editor.isEditor(value) &&
      'connect' in value &&
      'disconnect' in value &&
      'sharedRoot' in value &&
      'applyRemoteEvents' in value &&
      'flushLocalChanges' in value &&
      'storeLocalChange' in value
    );
  },
  connected(editor: YjsEditor): boolean {
    return connectSet.has(editor);
  },

  connect(editor: YjsEditor): void {
    editor.connect();
  },

  disconnect(editor: YjsEditor): void {
    editor.disconnect();
  },

  applyRemoteEvents(editor: YjsEditor, events: Array<YEvent>, transaction: Transaction): void {
    editor.applyRemoteEvents(events, transaction);
  },

  localChanges(editor: YjsEditor): LocalChange[] {
    return localChanges.get(editor) ?? [];
  },

  storeLocalChange(editor: YjsEditor, op: Operation): void {
    editor.storeLocalChange(op);
  },

  flushLocalChanges(editor: YjsEditor): void {
    editor.flushLocalChanges();
  },
};

// Legacy blocks render data.delta with the block ID as their temporary textId.
// Opening or selecting a block must stay read-only.
function prepareLegacyTextEdit(editor: YjsEditor, op: Operation) {
  if (editor.readOnly) return;
  if (op.type === 'insert_node' || op.type === 'remove_node') {
    if (!Text.isText(op.node) || !op.node.text) return;
  } else if (op.type === 'split_node') {
    // A partial mark splits its leaf before set_node. Capture the original
    // selection while both endpoints still map to the unsplit shared text.
    if (!Text.isText(Editor.node(editor, op.path)[0])) return;
  } else if (op.type !== 'insert_text' && op.type !== 'remove_text' && op.type !== 'set_node') {
    return;
  }

  if (op.path.length < 3) return;
  const blockPath = op.path.slice(0, -2);
  const [block] = Editor.node(editor, blockPath);

  if (!Element.isElement(block) || !block.blockId || !Array.isArray((block.data as BlockData)?.delta)) return;
  const row = block.children[op.path[op.path.length - 2]];

  if (!Element.isElement(row) || row.textId !== block.blockId) return;
  editor.flushLocalChanges();
  promoteLegacyText(editor.sharedRoot, block.blockId, block.data as BlockData);
}

export function withYjs<T extends Editor>(
  editor: T,
  initialDoc: Doc,
  opts?: {
    id?: string;
    firstBody?: FirstBodyOwner;
    readOnly: boolean;
    localOrigin: CollabOrigin;
    readSummary?: boolean;
    onContentChange?: (content: Descendant[]) => void;
    uploadFile?: (file: File) => Promise<string>;
    onSelectionChange?: (editor: YjsEditor) => void;
  }
): T & YjsEditor {
  let doc = initialDoc;
  const {
    uploadFile,
    localOrigin = CollabOrigin.Local,
    readSummary,
    onContentChange,
    readOnly = true,
    onSelectionChange,
  } = opts ?? {};
  const e = editor as T & YjsEditor;
  const { apply, onChange, select } = e;

  e.firstBody = opts?.firstBody;
  e.firstBody?.attachEditor(e);
  e.interceptLocalChange = false;
  e.readOnly = readOnly;
  e.uploadFile = uploadFile;

  e.sharedRoot = doc.getMap(YjsEditorKey.data_section) as YSharedRoot;

  const initializeDocumentContent = (content = yDocToSlateContent(doc)) => {
    if (!content) {
      return;
    }

    const selection = e.selection;

    if (readSummary) {
      e.children = content.children.slice(0, 10);
    } else {
      e.children = content.children;
    }

    // `ReactEditor.hasRange` only checks path existence, not whether each
    // offset is within its node's text length. After a content swap the path
    // can still resolve while the offset overshoots the new text — that's the
    // "Cannot resolve a DOM point from Slate point" precondition. Use the
    // offset-aware validator instead.
    if (selection && !isValidSelection(e, selection)) {
      try {
        Transforms.select(e, Editor.start(editor, [0]));
      } catch (err) {
        console.error(err);
        editor.deselect();
      }
    }

    onContentChange?.(content.children);
    Editor.normalize(e, { force: true });
  };

  const applyIntercept = (op: Operation) => {
    if (op.type !== 'set_selection' && !e.interceptLocalChange && e.firstBody && !e.firstBody.allowSlateMutation()) return;
    if (YjsEditor.connected(e) && !e.interceptLocalChange) {
      prepareLegacyTextEdit(e, op);
      YjsEditor.storeLocalChange(e, op);
    }

    apply(op);
  };

  e.applyRemoteEvents = (events: Array<YEvent>, transaction: Transaction) => {
    console.time('applyRemoteEvents');
    // Flush local changes to ensure all local changes are applied before processing remote events
    YjsEditor.flushLocalChanges(e);

    // Snapshot updates can insert text before a still-valid offset. Follow the
    // same content through Slate operations, keeping a caret before a peer's
    // insertion at the exact same point.
    const selection = transaction.origin === null && e.selection
      ? Editor.rangeRef(e, e.selection, { affinity: Range.isCollapsed(e.selection) ? 'backward' : 'inward' })
      : null;

    e.interceptLocalChange = true;
    try {
      const paste = !readSummary && blankPagePaste(e, events, doc);

      if (paste) {
        const hasCaret = Boolean(e.selection);

        initializeDocumentContent(paste);
        // Follow the original blank line. The paste command and undo manager
        // restore their own final selection after the transaction completes.
        if (hasCaret) Transforms.select(e, Editor.start(e, [e.children.length - 1]));
      } else {
        translateYEvents(e, events);
      }

      if (selection?.current) {
        Transforms.select(e, selection.current);
      }

      ensureValidSelection(e);
    } finally {
      selection?.unref();
      e.interceptLocalChange = false;
      console.timeEnd('applyRemoteEvents');
    }
  };

  const handleYEvents = (events: Array<YEvent>, transaction: Transaction) => {
    if (
      transaction.origin === CollabOrigin.Local ||
      transaction.origin === CollabOrigin.InlineComment ||
      transaction.origin === CollabOrigin.InlineCommentAuthorized
    ) {
      return;
    }

    YjsEditor.applyRemoteEvents(e, events, transaction);
  };

  // When the sync layer is about to destroy this doc (version-reset or revert),
  // it emits 'reset' before calling doc.destroy(). We must disconnect the editor
  // immediately so that:
  //   1. observeDeep events from the dying doc don't mutate editor.children
  //   2. Slate's <Editable> layout effect doesn't try to sync a stale selection
  //      against DOM nodes that no longer exist (the "Cannot resolve a DOM point"
  //      crash triggered by flushSync in react-use-websocket).
  const handleDocReset = () => {
    if (!YjsEditor.connected(e)) return;
    console.debug('[Version] withYjs: doc reset received, disconnecting editor for docId=%s', doc.guid);
    try {
      e.deselect();
    } catch {
      // Selection may already be null — safe to ignore.
    }

    e.disconnect();
  };

  doc.on('reset', handleDocReset);

  e.connect = () => {
    if (YjsEditor.connected(e)) {
      throw new Error('Already connected');
    }

    initializeDocumentContent();
    e.sharedRoot.observeDeep(handleYEvents);
    connectSet.add(e);
  };

  e.disconnect = () => {
    if (!YjsEditor.connected(e)) {
      return;
    }

    doc.off('reset', handleDocReset);
    e.sharedRoot.unobserveDeep(handleYEvents);
    connectSet.delete(e);
  };

  e.activateFirstBody = (canonical) => {
    if (!e.firstBody) throw new Error('This editor does not own a detached row-page body.');
    const connected = YjsEditor.connected(e);

    doc.off('reset', handleDocReset);
    if (connected) e.sharedRoot.unobserveDeep(handleYEvents);
    doc = canonical;
    e.sharedRoot = canonical.getMap(YjsEditorKey.data_section) as YSharedRoot;
    e.firstBody = undefined;
    doc.on('reset', handleDocReset);
    if (connected) e.sharedRoot.observeDeep(handleYEvents);
    const content = yDocToSlateContent(canonical);

    // Keeping the same Slate nodes preserves DOM identity, focus and caret for
    // the common first-writer case. Current peer blocks may require a refresh.
    if (content && JSON.stringify(content.children) !== JSON.stringify(e.children)) initializeDocumentContent();
  };

  e.storeLocalChange = (op) => {
    const changes = localChanges.get(e) ?? [];

    localChanges.set(e, [...changes, { op, slateContent: e.children }]);
  };

  e.flushLocalChanges = (origin = localOrigin) => {
    const changes = YjsEditor.localChanges(e);

    // Check before removing the queue: the sealing owner permits its final
    // authorized flush and refuses all later imperative writes.
    if (changes.some(({ op }) => op.type !== 'set_selection')) e.firstBody?.assertMutable();
    localChanges.delete(e);
    // parse changes and apply to ydoc
    doc.transact(() => {
      changes.forEach((change) => {
        applyToYjs(doc, editor, change.op, change.slateContent);
      });
    }, origin);
  };

  // Proxy the select function with error handling
  const selectWithErrorHandling = (...args: Parameters<typeof select>) => {
    try {
      return select.apply(e, args);
    } catch (error) {
      console.error('Editor select operation failed:', error);
      console.warn('Selection arguments:', args);

      // Try to fallback to a safe selection
      try {
        if (e.children.length > 0) {
          // Try to select the start of the first block
          const startPoint = Editor.start(e, [0]);

          if (startPoint) {
            select.call(e, startPoint);
            console.info('Fallback to document start selection');
            return;
          }
        }
      } catch (fallbackError) {
        console.error('Fallback selection also failed:', fallbackError);
      }

      // Last resort: deselect
      try {
        e.deselect();
        console.info('Deselected as last resort');
      } catch (deselectError) {
        console.error('Even deselect failed:', deselectError);
      }
    }
  };

  e.apply = applyIntercept;
  e.select = selectWithErrorHandling;

  e.onChange = () => {
    if (YjsEditor.connected(e)) {
      YjsEditor.flushLocalChanges(e);
      if (onSelectionChange) {
        onSelectionChange(e);
      }
    }

    onChange();
  };

  return e;
}

// A plain multiline paste into a blank page leaves its original empty line
// below the pasted paragraphs. Slate copies and normalizes the growing root
// for each insert. For large runs and their inverse, use the same projection
// as page open. Preserve incremental operations whenever refs need rebasing.
function blankPagePaste(editor: YjsEditor, events: YEvent[], doc: Doc): Element | undefined {
  const blocks = events.find(({ path }) => path.length === 2 && path[0] === 'document' && path[1] === 'blocks');
  const count = blocks?.changes.keys.size ?? 0;

  if (count < 500 || editor.firstBody || !Editor.isNormalizing(editor)) return;
  if (editor.selection && Range.isExpanded(editor.selection)) return;
  if (Editor.pathRefs(editor).size || Editor.rangeRefs(editor).size || Editor.pointRefs(editor).size) return;

  const before = editor.children;

  if (before.length !== 1 && before.length !== count + 1) return;
  const content = yDocToSlateContent(doc);

  if (!content) return;
  const [single, many] = before.length === 1 ? [before, content.children] : [content.children, before];

  if (single.length !== 1 || many.length !== count + 1) return;
  const blank = single[0];
  const last = many[count];

  if (!Element.isElement(blank) || !Element.isElement(last) || blank.blockId !== last.blockId) return;
  if (Node.string(blank) || Node.string(last)) return;
  if (!plainParagraph(blank) || !many.every(plainParagraph)) return;

  return content;
}

function plainParagraph(node: Descendant) {
  if (!Element.isElement(node) || node.type !== BlockType.Paragraph || node.children.length !== 1) return false;
  const wrapper = node.children[0];

  if (!Element.isElement(wrapper) || wrapper.type !== YjsEditorKey.text || wrapper.children.length !== 1) return false;
  const text = wrapper.children[0];

  return Text.isText(text) && Object.keys(text).length === 1;
}
