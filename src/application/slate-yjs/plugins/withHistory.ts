import { Editor, Transforms } from 'slate';
import { ReactEditor } from 'slate-react';
import * as Y from 'yjs';

import { replaySplitEdits } from '@/application/slate-yjs/utils/peer-split';
import { relativeRangeToSlateRange, slateRangeToRelativeRange } from '@/application/slate-yjs/utils/positions';
import { LEGACY_TEXT_PROMOTION } from '@/application/slate-yjs/utils/promoteLegacyText';
import { isValidSelection } from '@/application/slate-yjs/utils/transformSelection';
import { attachMoves, noteOutsideEdits, stepHistoryKeepingPeerEdits } from '@/application/slate-yjs/utils/undo-moves';
import { getDocument } from '@/application/slate-yjs/utils/yjs';
import { CollabOrigin } from '@/application/types';

import { HistoryStackItem, RelativeRange } from '../types';

import { YjsEditor } from './withYjs';

const LAST_SELECTION: WeakMap<Editor, RelativeRange | null> = new WeakMap();
const LOCAL_ORIGINS = [CollabOrigin.Local, CollabOrigin.LocalManual, null];

type HistoryStackEvent = {
  stackItem: Y.UndoManager['undoStack'][number];
  changedParentTypes: Y.Transaction['changedParentTypes'];
  type: 'redo' | 'undo';
};

type UndoManagerUpdatedEventApi = {
  on: (eventName: 'stack-item-updated', handler: (event: HistoryStackEvent) => void) => void;
  off: (eventName: 'stack-item-updated', handler: (event: HistoryStackEvent) => void) => void;
};

function rememberSelection(editor: YjsEditor) {
  const { selection } = editor;

  try {
    LAST_SELECTION.set(editor, selection && slateRangeToRelativeRange(editor.sharedRoot, editor, selection));
  } catch {
    // A selection can outlive the shared text it points to.
  }
}

export type YHistoryEditor = YjsEditor & {
  undoManager: Y.UndoManager;
  undo: () => void;
  redo: () => void;
};
// eslint-disable-next-line @typescript-eslint/no-redeclare
export const YHistoryEditor = {
  isYHistoryEditor(value: unknown): value is YHistoryEditor {
    return (
      YjsEditor.isYjsEditor(value) &&
      'undoManager' in value &&
      typeof (value as YHistoryEditor).undo === 'function' &&
      typeof (value as YHistoryEditor).redo === 'function'
    );
  },

  closeGroup(editor: YjsEditor) {
    if (!YHistoryEditor.isYHistoryEditor(editor)) return;
    // Two groups can end in one keystroke, before Slate invokes onChange.
    // Anchor the caret in the flushed text for the next group's undo.
    editor.flushLocalChanges();
    rememberSelection(editor);
    editor.undoManager.stopCapturing();
  },

  canUndo(editor: YHistoryEditor) {
    return !editor.readOnly && editor.undoManager.undoStack.length > 0;
  },

  canRedo(editor: YHistoryEditor) {
    return !editor.readOnly && editor.undoManager.redoStack.length > 0;
  },
};

const HISTORY_TEXT_CLEANUP = Symbol('history-text-cleanup');

export function withYHistory<T extends YjsEditor>(editor: T): T & YHistoryEditor {
  const e = editor as T & YHistoryEditor;

  const document = getDocument(e.sharedRoot);

  if (!document) {
    return e;
  }

  const createUndoManager = () =>
    new Y.UndoManager(getDocument(e.sharedRoot), { trackedOrigins: new Set(), captureTimeout: 200 });

  e.undoManager = createUndoManager();

  // Yjs 14.0.0-1 never takes a manager off its document, which the next editor of the page uses too. All managers
  // have the same ranges of deleted ids and lengthen them when they merge changes, so one that went on recording
  // for a closed editor would spoil the steps of an open one.
  const setRecording = (isRecording: boolean) => {
    const { trackedOrigins } = e.undoManager;

    LOCAL_ORIGINS.forEach((origin) => (isRecording ? trackedOrigins.add(origin) : trackedOrigins.delete(origin)));
  };

  const { onChange, applyRemoteEvents } = e;

  e.onChange = () => {
    onChange();
    rememberSelection(e);
  };

  e.applyRemoteEvents = (events, transaction) => {
    // Yjs computes text deltas lazily and can delete redundant formatting
    // markers while doing so. Keep that cleanup out of the histories of all
    // editors on this document: it runs in the first one that gets the events,
    // which need not be the one that has made the undo.
    if (transaction.origin instanceof Y.UndoManager) {
      transaction.doc.transact(() => {
        for (const event of events) {
          if (event instanceof Y.YTextEvent) void event.delta;
        }
      }, HISTORY_TEXT_CLEANUP);
    }

    applyRemoteEvents(events, transaction);
    // The caret can only be anchored in the shared text after promotion.
    if (transaction.origin === LEGACY_TEXT_PROMOTION) rememberSelection(e);
  };

  const handleStackItemChanged = ({ stackItem, changedParentTypes }: HistoryStackEvent) => {
    attachMoves(e.sharedRoot, e.undoManager, stackItem, changedParentTypes);

    try {
      // Yjs 14.0.0-1 emits `stack-item-added` again when a transaction is
      // merged into the latest item. Newer Yjs versions emit
      // `stack-item-updated` instead. In either case, keep the selection from
      // before the first transaction and refresh the final selection.
      if (!stackItem.meta.has('selectionBefore')) {
        stackItem.meta.set('selectionBefore', LAST_SELECTION.get(e));
      }

      stackItem.meta.set('selection', e.selection && slateRangeToRelativeRange(e.sharedRoot, e, e.selection));
    } catch (e) {
      // console.error(e);
    }
  };

  const handleStackItemPopped = ({ stackItem, type }: HistoryStackEvent) => {
    // UndoManager creates the inverse item before emitting stack-item-popped.
    // Carry the original boundary selections to it so redo restores the final
    // cursor, and the next undo restores the initial cursor again.
    const inverseStack = type === 'undo' ? e.undoManager.redoStack : e.undoManager.undoStack;
    const inverseItem = inverseStack[inverseStack.length - 1] as HistoryStackItem | undefined;

    if (inverseItem) {
      inverseItem.meta.set('selection', stackItem.meta.get('selectionBefore'));
      inverseItem.meta.set('selectionBefore', stackItem.meta.get('selection'));
    }

    const relativeSelection = stackItem.meta.get('selectionBefore') as RelativeRange | null;

    if (!relativeSelection) {
      return;
    }

    const selection = relativeRangeToSlateRange(e.sharedRoot, relativeSelection);

    if (!selection || !ReactEditor.hasRange(editor, selection)) {
      const startPoint = Editor.start(e, [0]);

      if (isValidSelection(e, { anchor: startPoint, focus: startPoint })) {
        Transforms.select(e, startPoint);
      }

      return;
    }

    if (isValidSelection(e, selection)) {
      Transforms.select(e, selection);
    }
  };

  const handleTransaction = (transaction: Y.Transaction) => {
    noteOutsideEdits(e.sharedRoot, e.undoManager, transaction);
    replaySplitEdits(e.sharedRoot, e.undoManager, transaction);
  };

  const { connect } = e;
  // The pinned Yjs typings predate `stack-item-updated`, although newer
  // runtimes support it. Keep the compatibility cast local to this event.
  let updatedEventApi = e.undoManager as unknown as UndoManagerUpdatedEventApi;

  e.connect = () => {
    setRecording(true);
    connect();
    e.sharedRoot.doc?.on('afterTransaction', handleTransaction);
    e.undoManager.on('stack-item-added', handleStackItemChanged);
    updatedEventApi.on('stack-item-updated', handleStackItemChanged);
    e.undoManager.on('stack-item-popped', handleStackItemPopped);
  };

  const { disconnect } = e;

  e.disconnect = () => {
    e.sharedRoot.doc?.off('afterTransaction', handleTransaction);
    e.undoManager.off('stack-item-added', handleStackItemChanged);
    updatedEventApi.off('stack-item-updated', handleStackItemChanged);
    e.undoManager.off('stack-item-popped', handleStackItemPopped);
    disconnect();
    setRecording(false);
  };

  const activateFirstBody = e.activateFirstBody;

  e.activateFirstBody = (doc) => {
    e.undoManager.destroy();
    e.sharedRoot.doc?.off('afterTransaction', handleTransaction);
    activateFirstBody(doc);
    e.undoManager = createUndoManager();
    updatedEventApi = e.undoManager as unknown as UndoManagerUpdatedEventApi;
    // A save can end after its editor has been closed.
    if (YjsEditor.connected(e)) {
      setRecording(true);
      e.sharedRoot.doc?.on('afterTransaction', handleTransaction);
      e.undoManager.on('stack-item-added', handleStackItemChanged);
      updatedEventApi.on('stack-item-updated', handleStackItemChanged);
      e.undoManager.on('stack-item-popped', handleStackItemPopped);
    }

    LAST_SELECTION.delete(e);
  };

  e.undo = () => {
    if (!e.readOnly && YjsEditor.connected(e)) {
      if (e.firstBody && !e.firstBody.allowSlateMutation()) return;
      YjsEditor.flushLocalChanges(e);
      stepHistoryKeepingPeerEdits(e.sharedRoot, e.undoManager, 'undo');
    }
  };

  e.redo = () => {
    if (!e.readOnly && YjsEditor.connected(e)) {
      if (e.firstBody && !e.firstBody.allowSlateMutation()) return;
      YjsEditor.flushLocalChanges(e);
      stepHistoryKeepingPeerEdits(e.sharedRoot, e.undoManager, 'redo');
    }
  };

  return e;
}
