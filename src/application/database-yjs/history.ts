import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import * as Y from 'yjs';

import {
  captureCompetingValues,
  getCellEdit,
  ownsCellEdit,
  recordCellEdit,
  restoreCompetingCellValue,
} from '@/application/database-yjs/cell-history';
import { useDatabaseContext, useRow } from '@/application/database-yjs/context';
import { FieldType } from '@/application/database-yjs/database.type';
import {
  isSelection,
  recordSelection,
  replaySelection,
} from '@/application/database-yjs/fields/select-option/multi-select-history';
import { replayChangesNewerCell } from '@/application/database-yjs/fields/text/rich-text-guard';
import { notifyRichTextNewer } from '@/application/database-yjs/fields/text/rich-text-notice';
import { isDatabaseHistoryDocumentImmutable } from '@/application/database-yjs/immutable';
import { assertDocExists } from '@/application/slate-yjs/utils/yjs';
import { FieldId, RowId, YDoc, YjsDatabaseKey, YjsEditorKey, YSharedRoot } from '@/application/types';

export type DatabaseHistoryPolicy = 'capture' | 'skip';
export type DatabaseRowHistoryPolicy = DatabaseHistoryPolicy;

export type DatabaseHistoryAction = {
  type: string;
  rowId?: RowId;
  fieldId?: FieldId;
  fieldType?: FieldType | number;
  policy?: DatabaseHistoryPolicy;
  historyGroup?: object;
};
export type DatabaseRowHistoryAction = DatabaseHistoryAction;

type DatabaseHistoryGroup = object;

export class DatabaseHistoryOrigin {
  constructor(public readonly action: DatabaseHistoryAction, readonly group: DatabaseHistoryGroup | null = null) {}
}

export class DatabaseNoHistoryOrigin {
  constructor(public readonly action: DatabaseHistoryAction, readonly group: DatabaseHistoryGroup | null = null) {}
}

export class DatabaseRowHistoryOrigin extends DatabaseHistoryOrigin {}
export class DatabaseRowNoHistoryOrigin extends DatabaseNoHistoryOrigin {}

type HistorySubscriber = () => void;

type StackItem = Y.UndoManager['undoStack'][number];

const MAX_HISTORY_ENTRIES = 100;

type StackItemAddedEvent = {
  stackItem: StackItem;
  changedParentTypes: Y.Transaction['changedParentTypes'];
  origin?: unknown;
  type: 'undo' | 'redo';
};

type HistorySourceKind = 'database' | 'row';

/**
 * Whether a step replaced earlier rows of a dashboard with `item`. Undo and Redo put the earlier rows back, and that
 * alone removes `item`. Yjs does not put them back when somebody else stored rows at the same moment. Then `item` has
 * to stay, or the dashboard would be empty for everybody.
 */
function replacedDashboardRows(item: Y.Item, { insertions, deletions }: StackItem): boolean {
  if (item.parentSub !== YjsDatabaseKey.dashboard_rows) return false;
  for (let before = item.left; before; before = before.left) {
    if (Y.isDeleted(deletions, before.id) && !Y.isDeleted(insertions, before.id)) return true;
  }

  return false;
}

class DatabaseHistorySourceController {
  readonly undoManager: Y.UndoManager;

  private replayingItem?: StackItem;
  private replayingCell?: StackItem;
  private subscribers = new Set<HistorySubscriber>();
  private stackItemAddedSubscribers = new Set<
    (event: StackItemAddedEvent, source: DatabaseHistorySourceController) => void
  >();

  constructor(
    readonly kind: HistorySourceKind,
    readonly doc: YDoc,
    private readonly scope: Y.AbstractType<Y.YMapEvent<unknown>>,
    readonly rowId?: RowId,
    trackedOrigins = new Set<unknown>([DatabaseHistoryOrigin, DatabaseRowHistoryOrigin])
  ) {
    // Register first so redo keep references are released before this pinned
    // Yjs UndoManager replaces redoStack in its own afterTransaction handler.
    this.doc.on('afterTransaction', this.handleTrackedTransactionBeforeUndoManager);
    this.undoManager = new Y.UndoManager(this.scope, {
      trackedOrigins,
      captureTimeout: 0,
      deleteFilter: (item) => {
        if (this.replayingCell) restoreCompetingCellValue(item, this.replayingCell);

        return !this.replayingItem || !replacedDashboardRows(item, this.replayingItem);
      },
    });

    this.undoManager.on('stack-item-added', this.handleStackItemAdded);
    this.undoManager.on('stack-item-popped', this.notify);
  }

  canUndo() {
    return this.undoManager.undoStack.length > 0;
  }

  canRedo() {
    return this.undoManager.redoStack.length > 0;
  }

  clear() {
    this.undoManager.clear();
    this.notify();
  }

  clearRedo() {
    if (this.undoManager.redoStack.length === 0) return;

    // This Yjs version can only clear both stacks. Hide the undo stack while
    // clearing so redo items release their keep references without losing undo.
    const undoStack = this.undoManager.undoStack;

    this.undoManager.undoStack = [];

    try {
      this.undoManager.clear();
    } finally {
      this.undoManager.undoStack = undoStack;
    }

    this.notify();
  }

  discardStackItem(type: 'undo' | 'redo', stackItem: StackItem) {
    const stackKey = type === 'undo' ? 'undoStack' : 'redoStack';
    const otherStackKey = type === 'undo' ? 'redoStack' : 'undoStack';
    const sourceStack = this.undoManager[stackKey];
    const stackItemIndex = sourceStack.lastIndexOf(stackItem);

    if (stackItemIndex < 0) return;

    const otherStack = this.undoManager[otherStackKey];

    sourceStack.splice(stackItemIndex, 1);
    this.undoManager[stackKey] = [stackItem];
    this.undoManager[otherStackKey] = [];

    try {
      // Clearing the isolated item lets Yjs release keep references that are
      // no longer shared. Hiding both live stacks preserves retained actions.
      this.undoManager.clear();
    } catch (error) {
      sourceStack.splice(stackItemIndex, 0, stackItem);
      throw error;
    } finally {
      this.undoManager[stackKey] = sourceStack;
      this.undoManager[otherStackKey] = otherStack;
    }

    this.notify();
  }

  undo() {
    if (this.refuseReplayOfLatest('undo')) return null;

    const stack = this.undoManager.undoStack;
    const latest = stack[stack.length - 1];

    if (latest && (isSelection(latest) || getCellEdit(latest))) return this.replayStackItem('undo', latest);
    const result = this.undoManager.undo();

    this.notify();
    return result;
  }

  redo() {
    if (this.refuseReplayOfLatest('redo')) return null;

    const stack = this.undoManager.redoStack;
    const latest = stack[stack.length - 1];

    if (latest && (isSelection(latest) || getCellEdit(latest))) return this.replayStackItem('redo', latest);
    const result = this.undoManager.redo();

    this.notify();
    return result;
  }

  /**
   * Whether replaying the stack item would change a cell whose formatting
   * needs a newer client (rich text spec R49c).
   */
  wouldChangeNewerCell(stackItem: StackItem) {
    return this.kind === 'row' && replayChangesNewerCell(this.doc, stackItem);
  }

  /** Drops the next item of a stack when it may not be replayed, and tells the user. */
  private refuseReplayOfLatest(type: 'undo' | 'redo') {
    const stack = type === 'undo' ? this.undoManager.undoStack : this.undoManager.redoStack;
    const stackItem = stack[stack.length - 1];

    if (!stackItem || !this.wouldChangeNewerCell(stackItem)) return false;

    this.discardStackItem(type, stackItem);
    notifyRichTextNewer();
    return true;
  }

  replayStackItem(type: 'undo' | 'redo', stackItem: StackItem, databaseDoc?: YDoc) {
    const stackKey = type === 'undo' ? 'undoStack' : 'redoStack';
    const sourceStack = this.undoManager[stackKey];
    const stackItemIndex = sourceStack.lastIndexOf(stackItem);

    if (stackItemIndex < 0) return null;
    if (isSelection(stackItem)) {
      this.discardStackItem(type, stackItem);
      return replaySelection(this.doc, this.undoManager, type, stackItem, databaseDoc);
    }

    const cellEdit = getCellEdit(stackItem);

    // Never delete a cell we created if a peer has since populated it.
    if (cellEdit && !ownsCellEdit(this.doc, cellEdit)) {
      this.discardStackItem(type, stackItem);
      return null;
    }

    sourceStack.splice(stackItemIndex, 1);
    const isolatedStack = [stackItem];

    this.undoManager[stackKey] = isolatedStack;
    this.replayingItem = stackItem;
    if (cellEdit) this.replayingCell = stackItem;

    try {
      return type === 'undo' ? this.undoManager.undo() : this.undoManager.redo();
    } finally {
      this.replayingItem = undefined;
      this.replayingCell = undefined;
      // Restore the source stack without the selected item. If replay threw
      // before consuming it, put it back at its original position.
      this.undoManager[stackKey] = sourceStack;

      if (isolatedStack.includes(stackItem)) {
        sourceStack.splice(stackItemIndex, 0, stackItem);
      }

      this.notify();
    }
  }

  getSnapshot() {
    return (this.canUndo() ? 1 : 0) | (this.canRedo() ? 2 : 0);
  }

  subscribe(subscriber: HistorySubscriber) {
    this.subscribers.add(subscriber);

    return () => {
      this.subscribers.delete(subscriber);
    };
  }

  subscribeStackItemAdded(subscriber: (event: StackItemAddedEvent, source: DatabaseHistorySourceController) => void) {
    this.stackItemAddedSubscribers.add(subscriber);

    return () => {
      this.stackItemAddedSubscribers.delete(subscriber);
    };
  }

  /**
   * Detaches from the doc for good. The items the undo stacks kept alive in the
   * doc are released, and nothing reachable from the doc refers to this
   * controller or its subscribers any more.
   */
  dispose() {
    this.subscribers.clear();
    this.stackItemAddedSubscribers.clear();
    this.doc.off('afterTransaction', this.handleTrackedTransactionBeforeUndoManager);

    try {
      this.undoManager.clear();
    } catch {
      // The doc may already be destroyed; its items go with it.
    }

    // The pinned Yjs UndoManager cannot remove its own transaction listener.
    // Without a scope or tracked origins it records nothing, so a later source
    // on the same doc is the only one that captures the owner's writes.
    this.undoManager.trackedOrigins.clear();
    this.undoManager.scope = [];
    this.undoManager.destroy();
  }

  private handleStackItemAdded = (event: StackItemAddedEvent) => {
    if (this.kind === 'row' && event.origin instanceof DatabaseHistoryOrigin) {
      const { type, fieldType, fieldId } = event.origin.action;

      if (type === 'cell.update' && fieldType === FieldType.MultiSelect && fieldId) {
        recordSelection(this.doc, fieldId, event.stackItem, event.changedParentTypes);
      } else if ((type === 'cell.update' || type === 'cell.update-date-range') && fieldId && fieldType !== undefined) {
        recordCellEdit(this.doc, event.stackItem, fieldId);
      }
    } else if (event.origin === this.undoManager && this.replayingCell) {
      recordCellEdit(this.doc, event.stackItem, getCellEdit(this.replayingCell)!.fieldId);
    }

    this.stackItemAddedSubscribers.forEach((subscriber) => subscriber(event, this));
    this.notify();
  };

  private handleTrackedTransactionBeforeUndoManager = (transaction: Y.Transaction) => {
    if (this.kind === 'row' && !transaction.local) captureCompetingValues(transaction, this.undoManager);
    if (!(transaction.origin instanceof DatabaseHistoryOrigin)) return;
    if (
      !this.undoManager.trackedOrigins.has(transaction.origin) &&
      !this.undoManager.trackedOrigins.has(transaction.origin.constructor)
    ) {
      return;
    }

    const scope = this.scope as unknown as Y.AbstractType<Y.YEvent>;

    if (!transaction.changedParentTypes.has(scope)) return;

    this.clearRedo();
  };

  private notify = () => {
    this.subscribers.forEach((subscriber) => subscriber());
  };
}

type DatabaseHistoryStackEntry = {
  source: DatabaseHistorySourceController;
  stackItem: StackItem;
};

type DatabaseHistoryStackGroup = {
  isCurrent?: () => boolean;
  group: DatabaseHistoryGroup;
  entries: DatabaseHistoryStackEntry[];
};

export class DatabaseHistoryManager {
  private databaseSource: DatabaseHistorySourceController | null = null;
  /**
   * History sources on other database or row docs. Each is released when its
   * doc or this manager's doc is destroyed; unwatch removes the destroy listener.
   */
  private foreignSources = new Map<YDoc, { source: DatabaseHistorySourceController; unwatch: () => void }>();
  private watchesOwnDocDestroy = false;
  // Yjs matches origin constructors exactly. A private subclass lets this
  // manager own foreign writes without adding them to the source's history.
  private readonly foreignDatabaseOrigin = class extends DatabaseHistoryOrigin {};
  private readonly foreignRowOrigin = class extends DatabaseRowHistoryOrigin {};
  private rowSources = new WeakMap<YDoc, DatabaseHistorySourceController>();
  private sourceUnsubscribers = new WeakMap<DatabaseHistorySourceController, () => void>();
  private sourceSubscribers = new WeakMap<DatabaseHistorySourceController, () => void>();
  private sources = new Set<DatabaseHistorySourceController>();
  private undoStack: DatabaseHistoryStackGroup[] = [];
  private redoStack: DatabaseHistoryStackGroup[] = [];
  private subscribers = new Set<HistorySubscriber>();
  private replaying: 'undo' | 'redo' | null = null;
  private replayedEntries: DatabaseHistoryStackEntry[] = [];
  private pendingActions = new Set<() => void>();

  constructor(readonly databaseDoc: YDoc) {
    this.registerDatabaseDoc(databaseDoc);
  }

  canUndo() {
    this.pruneStacks();
    return this.pendingActions.size > 0 || this.undoStack.length > 0;
  }

  canRedo() {
    this.pruneStacks();
    return this.redoStack.length > 0;
  }

  clear() {
    this.cancelPendingActions();
    this.sources.forEach((source) => source.clear());
    this.undoStack = [];
    this.redoStack = [];
    this.notify();
  }

  undo() {
    // A prepared edit has no Yjs writes yet. Undo cancels it before it can
    // commit, including when there are no earlier stack entries.
    if (this.cancelPendingActions()) {
      this.notify();
      return null;
    }

    return this.replay('undo');
  }

  redo() {
    this.cancelPendingActions();
    return this.replay('redo');
  }

  /** The group of the entry the next undo replays, or `null` when there is none. */
  latestUndoGroup(): object | null {
    this.pruneStacks();
    return this.undoStack[this.undoStack.length - 1]?.group ?? null;
  }

  /**
   * Undo `group` only while it is still the latest undo entry and no prepared
   * edit is waiting (an undo would cancel that edit instead). The toast's
   * Undo after "Save for everyone" uses this: it never undoes a later action.
   */
  undoIfLatest(group: object): boolean {
    if (this.pendingActions.size > 0 || this.latestUndoGroup() !== group) return false;
    this.replay('undo');
    return true;
  }

  /** Track only selected server-created items in the same Yjs history as subsequent local edits. */
  recordCommittedInsertions(
    insertions: StackItem['insertions'],
    isCurrent: () => boolean,
    group: object = Object.freeze({})
  ) {
    if (!this.databaseSource || !insertions.clients.size) return;
    const stackItem: StackItem = { insertions, deletions: Y.createDeleteSet(), meta: new Map() };
    const entry = { source: this.databaseSource, stackItem };
    const existingGroup = this.undoStack.find((entry) => entry.group === group);

    this.databaseSource.undoManager.undoStack.push(stackItem);
    // Calendar setup may have created its date field before the row committed.
    // Keep that setup and the new membership in the same user-visible undo step.
    if (existingGroup) {
      existingGroup.entries.push(entry);
      const previousGuard = existingGroup.isCurrent;

      existingGroup.isCurrent = () => isCurrent() && (!previousGuard || previousGuard());
    } else {
      this.undoStack.push({ group, entries: [entry], isCurrent });
      this.trimUndoHistory();
      this.clearRedoHistory();
    }

    this.notify();
  }

  registerPendingAction(cancel: () => void) {
    this.pendingActions.add(cancel);
    this.notify();
    return () => {
      if (this.pendingActions.delete(cancel)) this.notify();
    };
  }

  private cancelPendingActions() {
    if (this.pendingActions.size === 0) return false;
    this.pendingActions.forEach((cancel) => cancel());
    this.pendingActions.clear();
    return true;
  }

  getSnapshot() {
    return (this.canUndo() ? 1 : 0) | (this.canRedo() ? 2 : 0);
  }

  registerRowDoc(rowId: RowId, rowDoc: YDoc) {
    registerRowDocManager(rowDoc, this);

    const existing = this.rowSources.get(rowDoc);

    if (existing) return existing;

    const controller = getOrCreateDatabaseRowHistoryController(rowDoc, rowId);

    if (!controller) return null;

    this.attachSource(controller);
    this.rowSources.set(rowDoc, controller);
    return controller;
  }

  createForeignDatabaseHistoryOrigin(databaseDoc: YDoc, action: DatabaseHistoryAction) {
    return this.createForeignHistoryOrigin(databaseDoc, action, 'database', this.foreignDatabaseOrigin);
  }

  createForeignRowHistoryOrigin(rowDoc: YDoc, action: DatabaseRowHistoryAction) {
    return this.createForeignHistoryOrigin(rowDoc, action, 'row', this.foreignRowOrigin);
  }

  private createForeignHistoryOrigin(
    doc: YDoc,
    action: DatabaseHistoryAction,
    kind: HistorySourceKind,
    Origin: typeof DatabaseHistoryOrigin
  ) {
    if (!this.foreignSources.has(doc)) {
      const scope = kind === 'database' ? getDatabaseHistoryScope(doc) : getDatabaseRowHistoryScope(doc);

      if (scope) {
        const source = new DatabaseHistorySourceController(
          kind,
          doc,
          scope,
          action.rowId,
          new Set([Origin])
        );
        const handleDestroy = () => this.releaseForeignDatabaseSource(doc);

        doc.on('destroy', handleDestroy);
        this.foreignSources.set(doc, {
          source,
          unwatch: () => doc.off('destroy', handleDestroy),
        });
        this.attachSource(source);

        if (!this.watchesOwnDocDestroy) {
          this.watchesOwnDocDestroy = true;
          this.databaseDoc.on('destroy', this.releaseForeignDatabaseSources);
        }
      }
    }

    return new Origin(action, action.historyGroup ?? activeDatabaseHistoryGroup);
  }

  /**
   * Stops recording this manager's writes to another database's doc and drops
   * what they recorded, so neither doc keeps the other reachable through the
   * source. A later write to that doc starts a new source.
   */
  releaseForeignDatabaseSource(databaseDoc: YDoc) {
    const entry = this.foreignSources.get(databaseDoc);

    if (!entry) return;

    this.foreignSources.delete(databaseDoc);
    entry.unwatch();
    this.detachSource(entry.source);
    entry.source.dispose();
    this.notify();
  }

  private releaseForeignDatabaseSources = () => {
    Array.from(this.foreignSources.keys()).forEach((databaseDoc) => {
      this.releaseForeignDatabaseSource(databaseDoc);
    });
  };

  subscribe(subscriber: HistorySubscriber) {
    this.subscribers.add(subscriber);

    return () => {
      this.subscribers.delete(subscriber);
    };
  }

  private registerDatabaseDoc(databaseDoc: YDoc) {
    const scope = getDatabaseHistoryScope(databaseDoc);

    if (!scope) return;

    this.databaseSource = new DatabaseHistorySourceController('database', databaseDoc, scope);
    this.attachSource(this.databaseSource);
  }

  attachRowController(rowDoc: YDoc, controller: DatabaseHistorySourceController) {
    if (this.rowSources.get(rowDoc) === controller) return;

    this.rowSources.set(rowDoc, controller);
    this.attachSource(controller);
  }

  private attachSource(source: DatabaseHistorySourceController) {
    this.sources.add(source);

    if (!this.sourceUnsubscribers.has(source)) {
      this.sourceUnsubscribers.set(source, source.subscribeStackItemAdded(this.handleStackItemAdded));
    }

    if (!this.sourceSubscribers.has(source)) {
      this.sourceSubscribers.set(source, source.subscribe(this.notify));
    }
  }

  /** Forgets a source: its subscriptions, and its entries in both stacks. */
  private detachSource(source: DatabaseHistorySourceController) {
    this.sources.delete(source);
    this.sourceUnsubscribers.get(source)?.();
    this.sourceUnsubscribers.delete(source);
    this.sourceSubscribers.get(source)?.();
    this.sourceSubscribers.delete(source);

    const withoutSource = (stack: DatabaseHistoryStackGroup[]) =>
      stack
        .map((group) => ({ ...group, entries: group.entries.filter((entry) => entry.source !== source) }))
        .filter((group) => group.entries.length > 0);

    this.undoStack = withoutSource(this.undoStack);
    this.redoStack = withoutSource(this.redoStack);
  }

  private handleStackItemAdded = (event: StackItemAddedEvent, source: DatabaseHistorySourceController) => {
    if (this.replaying) {
      if ((this.replaying === 'undo' && event.type === 'redo') || (this.replaying === 'redo' && event.type === 'undo')) {
        this.replayedEntries.push({ source, stackItem: event.stackItem });
      }

      return;
    }

    if (event.type !== 'undo') return;

    const group =
      event.origin instanceof DatabaseHistoryOrigin && event.origin.group ? event.origin.group : Object.freeze({});
    // Asynchronous parts of one action can finish after another action. Keep
    // their entries with the original group without consuming the newer one.
    const existingGroup = this.undoStack.find((entry) => entry.group === group);
    const entry = { source, stackItem: event.stackItem };

    if (existingGroup) {
      existingGroup.entries.push(entry);
    } else {
      this.undoStack.push({ group, entries: [entry] });
      this.trimUndoHistory();
      this.clearRedoHistory(source);
    }

    this.notify();
  };

  private trimUndoHistory() {
    while (this.undoStack.length > MAX_HISTORY_ENTRIES) {
      const discardedGroup = this.undoStack.shift();

      discardedGroup?.entries.forEach((entry) => {
        entry.source.discardStackItem('undo', entry.stackItem);
      });
    }
  }

  private pruneStacks() {
    // Source replay temporarily isolates one native stack item. Subscribers may
    // read history during that transaction; the hidden entries are still valid.
    if (this.replaying) return;
    for (const type of ['undo', 'redo'] as const) {
      const stack = type === 'undo' ? this.undoStack : this.redoStack;

      while (stack.length > 0 && !this.hasAvailableEntry(stack[stack.length - 1], type)) {
        const discarded = stack.pop()!;

        discarded.entries.forEach((entry) => entry.source.discardStackItem(type, entry.stackItem));
      }
    }
  }

  private clearRedoHistory(sourceWithAlreadyClearedRedo?: DatabaseHistorySourceController) {
    this.redoStack = [];
    this.sources.forEach((source) => {
      if (source !== sourceWithAlreadyClearedRedo) {
        source.clearRedo();
      }
    });
  }

  private hasAvailableEntry(group: DatabaseHistoryStackGroup, type: 'undo' | 'redo') {
    const stackKey = type === 'undo' ? 'undoStack' : 'redoStack';

    return (
      (!group.isCurrent || group.isCurrent()) &&
      group.entries.some((entry) => entry.source.undoManager[stackKey].includes(entry.stackItem))
    );
  }

  private replay(type: 'undo' | 'redo') {
    this.pruneStacks();

    const sourceStack = type === 'undo' ? this.undoStack : this.redoStack;
    const targetStack = type === 'undo' ? this.redoStack : this.undoStack;

    while (sourceStack.length > 0) {
      const group = sourceStack.pop();

      if (!group) continue;

      // A group that would change a cell needing a newer client is dropped
      // whole, so the next undo continues with older history (R49c).
      if (group.entries.some((entry) => entry.source.wouldChangeNewerCell(entry.stackItem))) {
        group.entries.forEach((entry) => entry.source.discardStackItem(type, entry.stackItem));
        notifyRichTextNewer();
        this.notify();
        return null;
      }

      this.replaying = type;
      this.replayedEntries = [];
      let result: StackItem | null = null;

      try {
        // Entries are recorded in mutation order. Replaying in reverse makes a
        // compound action atomic while respecting dependencies between docs.
        for (let index = group.entries.length - 1; index >= 0; index -= 1) {
          const entry = group.entries[index];
          const replayed = entry.source.replayStackItem(type, entry.stackItem, this.databaseDoc);

          result = result ?? replayed;
        }
      } finally {
        this.replaying = null;

        if (this.replayedEntries.length > 0) {
          targetStack.push({
            group: group.group,
            entries: this.replayedEntries,
            isCurrent: group.isCurrent,
          });
        }

        this.replayedEntries = [];
        this.notify();
      }

      // Keep the default skip for ineffective native entries. An explicit
      // cell edit consumes one click even if superseded, or that click could
      // silently revert an unrelated row.
      if (result || group.entries.some(({ stackItem }) => isSelection(stackItem) || getCellEdit(stackItem))) return result;
    }

    this.notify();
    return null;
  }

  private notify = () => {
    this.subscribers.forEach((subscriber) => subscriber());
  };
}

const rowHistoryControllers = new WeakMap<YDoc, DatabaseHistorySourceController>();
const databaseHistoryManagers = new WeakMap<YDoc, DatabaseHistoryManager>();
const databaseHistoryRowDocs = new WeakMap<YDoc, Map<YDoc, RowId>>();
const rowDocManagers = new WeakMap<YDoc, Set<DatabaseHistoryManager>>();
let activeDatabaseHistoryGroup: DatabaseHistoryGroup | null = null;
let activeDatabaseHistoryOwner: DatabaseHistoryManager | null = null;

function registerRowDocManager(rowDoc: YDoc, manager: DatabaseHistoryManager) {
  let managers = rowDocManagers.get(rowDoc);

  if (!managers) {
    managers = new Set();
    rowDocManagers.set(rowDoc, managers);
  }

  managers.add(manager);
}

function attachRowControllerToManagers(rowDoc: YDoc, controller: DatabaseHistorySourceController) {
  rowDocManagers.get(rowDoc)?.forEach((manager) => {
    manager.attachRowController(rowDoc, controller);
  });
}

function getDatabaseHistoryScope(databaseDoc: YDoc): Y.AbstractType<Y.YMapEvent<unknown>> | null {
  return databaseDoc.getMap(YjsEditorKey.data_section) as YSharedRoot;
}

function getDatabaseRowHistoryScope(rowDoc: YDoc): YSharedRoot {
  return rowDoc.getMap(YjsEditorKey.data_section) as YSharedRoot;
}

export function getDatabaseHistoryPolicy(action: DatabaseHistoryAction): DatabaseHistoryPolicy {
  if (action.type.startsWith('relation.') || Number(action.fieldType) === FieldType.Relation) {
    return 'skip';
  }

  return action.policy ?? 'capture';
}

export const getDatabaseRowHistoryPolicy = getDatabaseHistoryPolicy;

export function createDatabaseHistoryGroup(): object {
  return Object.freeze({});
}

export function runDatabaseHistoryGroup<T>(mutate: () => T, historyGroup?: object): T {
  if (activeDatabaseHistoryGroup) return mutate();

  activeDatabaseHistoryGroup = historyGroup ?? createDatabaseHistoryGroup();

  try {
    return mutate();
  } finally {
    activeDatabaseHistoryGroup = null;
  }
}

/**
 * Groups synchronous database writes under one database's undo history, even
 * when an action updates views in other database documents. Foreign sources
 * have separate controllers so clearing or replaying this history cannot
 * consume unrelated actions from the source database's own history.
 */
export function runDatabaseHistoryGroupForDatabase<T>(databaseDoc: YDoc, mutate: () => T, historyGroup?: object): T {
  if (activeDatabaseHistoryOwner) return runDatabaseHistoryGroup(mutate, historyGroup);

  activeDatabaseHistoryOwner = getOrCreateDatabaseHistoryManager(databaseDoc);

  try {
    return runDatabaseHistoryGroup(mutate, historyGroup);
  } finally {
    activeDatabaseHistoryOwner = null;
  }
}

export function createDatabaseHistoryOrigin(action: DatabaseHistoryAction) {
  const group = action.historyGroup ?? activeDatabaseHistoryGroup;

  return getDatabaseHistoryPolicy(action) === 'capture'
    ? new DatabaseHistoryOrigin(action, group)
    : new DatabaseNoHistoryOrigin(action, group);
}

export function createDatabaseRowHistoryOrigin(action: DatabaseRowHistoryAction) {
  const group = action.historyGroup ?? activeDatabaseHistoryGroup;

  return getDatabaseHistoryPolicy(action) === 'capture'
    ? new DatabaseRowHistoryOrigin(action, group)
    : new DatabaseRowNoHistoryOrigin(action, group);
}

export function getOrCreateDatabaseHistoryManager(databaseDoc: YDoc) {
  const existing = databaseHistoryManagers.get(databaseDoc);

  if (existing) return existing;

  const manager = new DatabaseHistoryManager(databaseDoc);

  databaseHistoryManagers.set(databaseDoc, manager);
  databaseHistoryRowDocs.get(databaseDoc)?.forEach((rowId, rowDoc) => {
    manager.registerRowDoc(rowId, rowDoc);
  });
  return manager;
}

/**
 * Incrementally associates a row document with its database history. Database
 * views share the same row pipeline, so registration belongs at that boundary
 * instead of inside a Grid-specific component or a hook that rescans rowMap.
 *
 * Keep every Y.Doc instance seen for a row. A collab reset can replace the
 * canonical document while older undo stack entries still reference the
 * previous instance.
 */
export function registerDatabaseHistoryRowDoc(databaseDoc: YDoc, rowId: RowId, rowDoc: YDoc) {
  let rowDocs = databaseHistoryRowDocs.get(databaseDoc);

  if (!rowDocs) {
    rowDocs = new Map();
    databaseHistoryRowDocs.set(databaseDoc, rowDocs);
  }

  if (rowDocs.has(rowDoc)) return;

  rowDocs.set(rowDoc, rowId);
  databaseHistoryManagers.get(databaseDoc)?.registerRowDoc(rowId, rowDoc);
}

export function registerDatabaseHistoryRowDocs(databaseDoc: YDoc, rowMap: Record<RowId, YDoc>) {
  Object.entries(rowMap).forEach(([rowId, rowDoc]) => {
    registerDatabaseHistoryRowDoc(databaseDoc, rowId, rowDoc);
  });
}

export function getOrCreateDatabaseRowHistoryController(rowDoc: YDoc, rowId?: RowId) {
  const existing = rowHistoryControllers.get(rowDoc);

  if (existing) return existing;

  const scope = getDatabaseRowHistoryScope(rowDoc);

  if (!scope) return null;

  const controller = new DatabaseHistorySourceController('row', rowDoc, scope, rowId);

  rowHistoryControllers.set(rowDoc, controller);
  attachRowControllerToManagers(rowDoc, controller);
  return controller;
}

const localConditionsDocs = new WeakMap<YDoc, Set<Y.Doc>>();

/**
 * Batches a never-synced doc that stands in for part of this database (a
 * viewer's private filters and sorts) with the database's actions: an action
 * that writes it several times notifies its observers once. Returns the
 * unregister function.
 */
export function registerLocalConditionsDoc(databaseDoc: YDoc | null | undefined, localDoc: Y.Doc) {
  if (!databaseDoc) return () => undefined;
  let docs = localConditionsDocs.get(databaseDoc);

  if (!docs) {
    docs = new Set();
    localConditionsDocs.set(databaseDoc, docs);
  }

  docs.add(localDoc);
  return () => {
    docs?.delete(localDoc);
  };
}

function withLocalConditionsDocs(databaseDoc: YDoc, mutate: () => void) {
  const docs = localConditionsDocs.get(databaseDoc);

  if (!docs?.size) return mutate;
  // The local transactions close inside the database one, with no origin: the
  // writes stay viewer edits and never reach this database's undo history.
  return Array.from(docs).reduce<() => void>((inner, doc) => () => doc.transact(inner), mutate);
}

export function runDatabaseAction(databaseDoc: YDoc, action: DatabaseHistoryAction, mutate: () => void) {
  if (isDatabaseHistoryDocumentImmutable(databaseDoc)) return;
  const run = withLocalConditionsDocs(databaseDoc, mutate);

  runDatabaseHistoryGroup(() => {
    if (getDatabaseHistoryPolicy(action) === 'capture') {
      if (activeDatabaseHistoryOwner && activeDatabaseHistoryOwner.databaseDoc !== databaseDoc) {
        databaseDoc.transact(run, activeDatabaseHistoryOwner.createForeignDatabaseHistoryOrigin(databaseDoc, action));
        return;
      }

      getOrCreateDatabaseHistoryManager(databaseDoc);
    }

    databaseDoc.transact(run, createDatabaseHistoryOrigin(action));
  }, action.historyGroup);
}

export function runDatabaseRowAction(rowDoc: YDoc, action: DatabaseRowHistoryAction, mutate: () => void) {
  if (isDatabaseHistoryDocumentImmutable(rowDoc)) return;

  runDatabaseHistoryGroup(() => {
    if (getDatabaseHistoryPolicy(action) === 'capture') {
      getOrCreateDatabaseRowHistoryController(rowDoc, action.rowId);
    }

    rowDoc.transact(mutate, createDatabaseRowHistoryOrigin(action));
  }, action.historyGroup);
}

/** Capture a compound action's row writes in its initiating database's history. */
export function runDatabaseRowActionForDatabase(
  databaseDoc: YDoc,
  rowDoc: YDoc,
  action: DatabaseRowHistoryAction,
  mutate: () => void
) {
  if (isDatabaseHistoryDocumentImmutable(databaseDoc) || isDatabaseHistoryDocumentImmutable(rowDoc)) return;
  if (getDatabaseHistoryPolicy(action) !== 'capture') {
    runDatabaseRowAction(rowDoc, action, mutate);
    return;
  }

  runDatabaseHistoryGroup(() => {
    const manager = getOrCreateDatabaseHistoryManager(databaseDoc);

    rowDoc.transact(mutate, manager.createForeignRowHistoryOrigin(rowDoc, action));
  }, action.historyGroup);
}

export function executeDatabaseOperations(
  sharedRoot: YSharedRoot,
  operations: (() => void)[],
  operationName: string,
  action: DatabaseHistoryAction = { type: `database.${operationName}` }
) {
  console.time(operationName);
  const doc = assertDocExists(sharedRoot);

  runDatabaseAction(doc, action, () => {
    operations.forEach((op) => op());
  });

  console.timeEnd(operationName);
}

export function useDatabaseHistory(rowId?: RowId) {
  const manager = useDatabaseHistoryManager(rowId);
  const subscribe = useCallback((subscriber: HistorySubscriber) => manager.subscribe(subscriber), [manager]);
  const getSnapshot = useCallback(() => manager.getSnapshot(), [manager]);
  const historyState = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const undo = useCallback(() => {
    manager.undo();
  }, [manager]);

  const redo = useCallback(() => {
    manager.redo();
  }, [manager]);

  const clear = useCallback(() => {
    manager.clear();
  }, [manager]);

  return {
    canRedo: (historyState & 2) !== 0,
    canUndo: (historyState & 1) !== 0,
    clear,
    redo,
    undo,
    manager,
  };
}

/**
 * Returns the database history command object without subscribing the caller
 * to undo-stack notifications or deeply observing a row document. This is the
 * appropriate API for deferred reads such as document-level keyboard events.
 */
export function useDatabaseHistoryManager(rowId?: RowId) {
  const { databaseDoc, rowMap } = useDatabaseContext();
  const manager = useMemo(() => getOrCreateDatabaseHistoryManager(databaseDoc), [databaseDoc]);
  const rowDoc = rowId ? rowMap?.[rowId] : undefined;

  useEffect(() => {
    if (!rowId || !rowDoc) return;

    registerDatabaseHistoryRowDoc(databaseDoc, rowId, rowDoc);
  }, [databaseDoc, rowDoc, rowId]);

  return manager;
}

export function useDatabaseRowHistory(rowId?: RowId) {
  const { rowMap } = useDatabaseContext();
  const rowSharedRoot = useRow(rowId ?? '');
  const rowDoc = rowId ? (rowSharedRoot?.doc as YDoc | undefined) ?? rowMap?.[rowId] : undefined;
  const row = rowSharedRoot?.get(YjsEditorKey.database_row);
  const cells = row?.get(YjsDatabaseKey.cells);
  const controller = useMemo(() => {
    if (!rowDoc || !cells) return null;

    return getOrCreateDatabaseRowHistoryController(rowDoc, rowId);
  }, [cells, rowDoc, rowId]);
  const subscribe = useCallback(
    (subscriber: HistorySubscriber) => controller?.subscribe(subscriber) ?? (() => undefined),
    [controller]
  );
  const getSnapshot = useCallback(() => controller?.getSnapshot() ?? 0, [controller]);
  const historyState = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const undo = useCallback(() => {
    controller?.undo();
  }, [controller]);

  const redo = useCallback(() => {
    controller?.redo();
  }, [controller]);

  const clear = useCallback(() => {
    controller?.clear();
  }, [controller]);

  const runAction = useCallback(
    (action: DatabaseRowHistoryAction, mutate: () => void) => {
      if (!rowDoc) return false;

      runDatabaseRowAction(rowDoc, action, mutate);
      return true;
    },
    [rowDoc]
  );

  return {
    canRedo: (historyState & 2) !== 0,
    canUndo: (historyState & 1) !== 0,
    clear,
    redo,
    runAction,
    undo,
    undoManager: controller?.undoManager ?? null,
  };
}

export function useLatestDatabaseRowHistory() {
  return useDatabaseHistory();
}
