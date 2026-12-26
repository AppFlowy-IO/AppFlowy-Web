import * as Y from 'yjs';

import { YjsEditorKey, YMeta, YSharedRoot, YTextMap } from '@/application/types';

import { idSetOf, lengthOf, Piece, piecesOf, Run, RunMap, runsOf, slice, splitKey } from './moved-text';
import { movesOf } from './undo-moves';
import { getBlock, getChildrenArray } from './yjs';

import type { Moves } from './peer-edits';

type Entry = Y.UndoManager['undoStack'][number];
type Copies = [Run, Run][];
type Split = { kind: 'above' | 'split'; source: Y.Text; target: Y.Text; copies: Copies };
const correction = Symbol('split-correction');

// A document can arrive as one update containing later edits, another split, or even
// a restored block. Text IDs survive restoration but the Yjs map items do not.
function readSplit(texts: YTextMap, target: Y.Text): Split | undefined {
  const raw: unknown = target.getAttribute(splitKey);

  if (typeof raw !== 'string') return;
  let record: unknown;

  try {
    record = JSON.parse(raw);
  } catch {
    return;
  }

  if (!Array.isArray(record) || record.length !== 7) return;
  const [kind, key, oldClient, oldClock, client, clock, ranges] = record;

  if (kind !== 'above' && kind !== 'split') return;
  if (typeof key !== 'string' || !Array.isArray(ranges) || !ranges.length) return;
  const source = texts.get(key);
  const marker = target._map.get(splitKey);

  if (!(source instanceof Y.Text) || source === target || !source._item || !target._item || !marker) return;
  if (source._item.id.client !== oldClient || source._item.id.clock !== oldClock) return;
  if (target._item.id.client !== client || target._item.id.clock !== clock || marker.id.client !== client) return;

  const copies: Copies = [];
  let next = clock + 1;

  for (const range of ranges) {
    if (!Array.isArray(range) || range.length !== 5 || !range.every((n) => Number.isSafeInteger(n) && n >= 0)) return;
    const [from, start, to, offset, length] = range;

    if (!length || to !== client || offset < next || offset + length > marker.id.clock) return;
    copies.push([
      { client: from, clock: start, length },
      { client: to, clock: offset, length },
    ]);
    next = offset + length;
  }

  return { kind, source, target, copies };
}

function belongsTo(doc: Y.Doc, text: Y.Text, run: Run, deleted: boolean) {
  const end = run.clock + run.length;

  if (end > Y.getState(doc.store, run.client)) return false;
  let cursor = run.clock;

  while (cursor < end) {
    const item = Y.getItem(doc.store, Y.createID(run.client, cursor));

    if (!(item instanceof Y.Item) || item.parent !== text || item.parentSub !== null || (deleted && !item.deleted))
      return false;
    cursor = item.id.clock + item.length;
  }

  return true;
}

function remap(ids: Entry['insertions'], copies: RunMap<Run>) {
  return idSetOf(
    runsOf(ids).flatMap((run) =>
      copies
        .cut(run)
        .map(({ start, length, value, offset }) => (value ? slice(value, offset, length) : slice(run, start, length)))
    )
  );
}

// Prefix edits belong immediately before the character to their right. Edits to
// a moved suffix belong after the character to their left. Using the other edge
// can steal existing sentence text written beside the split before it happened.
function insertionPoint(split: Split, map: RunMap<Run>, written: RunMap<Entry>, start: Y.Item, owner: Entry) {
  const doc = split.source.doc;
  let item = start;
  let entry = owner;

  if (!doc) return;
  for (;;) {
    // Replacing the last character of a prefix anchors the insertion after
    // the character the very same history entry removed.
    const replaced = item.origin && Y.isDeleted(entry.deletions, item.origin);
    const before = split.kind === 'above' && !replaced;
    const anchor = before ? item.rightOrigin : item.origin;

    if (!anchor) return;
    const run = { client: anchor.client, clock: anchor.clock, length: 1 };
    const part = map.cut(run)[0];

    if (part?.value) return targetIndex(split.target, part.value, part.offset, before);

    // Edits inside another unshared insertion point at that insertion, not
    // at the split directly. Only follow anchors belonging to our own Undo.
    const earlier = written.cut(run)[0]?.value;

    if (!earlier) return;
    item = Y.getItem(doc.store, anchor);
    if (item.parent !== split.source) return;
    entry = earlier;
  }
}

function targetIndex(target: Y.Text, { client, clock }: Run, shift: number, before: boolean) {
  let index = 0;

  for (let p = target._start; p; p = p.right) {
    const offset = clock + shift - p.id.clock;
    const visible = !p.deleted && p.countable;

    if (p.id.client === client && offset >= 0 && offset < p.length) {
      return index + (visible ? offset + (before ? 0 : 1) : 0);
    }

    if (visible) index += p.length;
  }
}

function localInserts(doc: Y.Doc, history: Entry[], split: Split, map: RunMap<Run>) {
  const written = new RunMap(
    history.flatMap((entry) => runsOf(entry.insertions).map((run): [Run, Entry] => [run, entry]))
  );
  const moves: { entry: Entry; piece: Piece; from: number; at: number }[] = [];
  let index = 0;

  for (const piece of piecesOf(split.source)) {
    const current = index;

    index += piece.length;
    if (typeof piece.insert !== 'string') continue;
    for (const { length, start, value } of written.cut(piece)) {
      if (!value) continue;
      const item = Y.getItem(doc.store, Y.createID(piece.client, piece.clock + start));
      const at = insertionPoint(split, map, written, item, value);

      if (at !== undefined) moves.push({ entry: value, piece: slice(piece, start, length), from: current + start, at });
    }
  }

  return moves;
}

// Keep the deleted copy available to Yjs Undo just as its UndoManager does for
// tracked transactions. The correction itself must never be a separate step.
function keepForUndo(item: Y.Item) {
  for (let part: Y.Item | null = item; part && !part.keep; part = (part.parent as Y.Text)._item) part.keep = true;
}

// When both writers split the same paragraph, the shorter suffix is
// a split of the longer one. Only the owner of the later break rebases.
function rebaseSecondBreak(root: YSharedRoot, split: Split, map: RunMap<Run>, entry: Entry, moves: Moves) {
  if (moves.lines.length !== 1 || !moves.text.length || split.kind !== 'split') return;
  const [line] = moves.lines;

  if (line.kind !== 'split') return;
  const before = moves.text.map((both) => both.before);

  // Exact containment establishes the order even in a repeated word. Equal
  // offsets create a blank line, with the writer IDs breaking the tie.
  if (before.some((run) => map.cut(run).some((part) => !part.value))) return;
  if (
    lengthOf(before) === lengthOf(split.copies.map(([run]) => run)) &&
    moves.text[0].after.client < split.copies[0][1].client
  )
    return;

  const block = getBlock(line.after, root);
  const parent = block && getBlock(block.get(YjsEditorKey.block_parent), root);

  if (!parent || !root.doc) return;
  const doc = root.doc;
  const siblings = getChildrenArray(parent.get(YjsEditorKey.block_children), root);
  const ids = siblings?.toArray() ?? [];
  const index = ids.indexOf(line.after);
  const other = [index - 1, index + 1].find(
    (i) => ids[i] && getBlock(ids[i], root)?.get(YjsEditorKey.block_external_id) === split.target._item?.parentSub
  );

  if (index < 0 || other === undefined) return;

  return () => {
    // Undo of the second break should join the last two lines, without
    // restoring their text a second time in the original paragraph.
    line.before = ids[other];
    moves.text = moves.text.flatMap(({ before, after }) =>
      map.cut(before).map(({ start, offset, length, value }) => ({
        before: { ...slice(value!, offset, length), marks: before.marks },
        after: slice(after, start, length),
      }))
    );
    if (other < index) return;
    const client = doc.clientID;
    const clock = Y.getState(doc.store, client);

    siblings.delete(index, 1);
    siblings.insert(other, [line.after]);
    entry.insertions = idSetOf([...runsOf(entry.insertions), { client, clock, length: 1 }]);
  };
}

function applySplit(root: YSharedRoot, manager: Y.UndoManager, split: Split) {
  const { doc, undoStack: history } = manager;
  const { source, target, copies } = split;

  if (!history.length || source._item?.deleted || target._item?.deleted) return;
  if (!copies.every(([a, b]) => belongsTo(doc, source, a, true) && belongsTo(doc, target, b, false))) return;

  const map = new RunMap(copies);
  const moves = localInserts(doc, history, split, map);
  const reorder: (() => void)[] = [];
  const removed = history.flatMap((entry) => {
    const cuts = runsOf(entry.deletions).flatMap((run) =>
      map.cut(run).flatMap(({ value, offset, length }) => (value ? [{ entry, to: slice(value, offset, length) }] : []))
    );

    if (!cuts.length) return [];
    const structural = movesOf(entry);

    if (!structural) return cuts;
    // A move also deletes characters. Treating that as a user deletion on
    // both clients would erase both copies of the same text.
    const reconcile = rebaseSecondBreak(root, split, map, entry, structural);

    if (!reconcile) return [];
    reorder.push(reconcile);
    return cuts;
  });

  if (!moves.length && !removed.length) return;

  for (const order of reorder) doc.transact(order, correction);
  doc.transact(() => {
    // An insertion can include opening and closing format items. Undo must
    // own the entire write or it can leave an empty marked span behind.
    const inserted = new Map<Entry, Run[]>();

    for (const { piece, from, at, entry } of moves.reverse()) {
      const client = doc.clientID;
      const clock = Y.getState(doc.store, client);

      target.insert(at, piece.insert as string, { ...piece.marks });
      const length = Y.getState(doc.store, client) - clock;
      const runs = inserted.get(entry) ?? [];

      runs.push({ client, clock, length });
      inserted.set(entry, runs);
      source.delete(from, piece.length);
    }

    const moved = new RunMap(moves.map(({ piece }) => [piece, true]));

    for (const [entry, added] of inserted) {
      const kept = runsOf(entry.insertions).flatMap((run) =>
        moved.cut(run).flatMap(({ start, length, value }) => (value ? [] : [slice(run, start, length)]))
      );

      entry.insertions = idSetOf([...kept, ...added]);
    }

    const remove = new RunMap(removed.map(({ to }) => [to, true]));
    let end = target.length;

    for (const piece of piecesOf(target).reverse()) {
      end -= piece.length;
      for (const { value, start, length } of remove.cut(piece).reverse()) {
        if (!value) continue;
        target.delete(end + start, length);
        keepForUndo(Y.getItem(doc.store, Y.createID(piece.client, piece.clock + start)));
      }
    }

    for (const entry of new Set(removed.map((e) => e.entry))) entry.deletions = remap(entry.deletions, map);
  }, correction);
}

/** Only the editor that made an unseen edit can reroute it without duplicating a peer's repair. */
export function replaySplitEdits(sharedRoot: YSharedRoot, manager: Y.UndoManager, transaction: Y.Transaction) {
  if (transaction.local || !manager.undoStack.length) return;
  const meta = sharedRoot.get(YjsEditorKey.document)?.get(YjsEditorKey.meta) as YMeta | undefined;
  const texts = meta?.get(YjsEditorKey.text_map) as YTextMap | undefined;

  if (!texts) return;
  const changed = transaction.changed.get(texts as unknown as Y.AbstractType<Y.YEvent>);

  if (!changed) return;
  for (const key of changed) {
    if (!key) continue;
    const target = texts.get(key);
    const id = target?._item?.id;

    if (!(target instanceof Y.Text) || !id || id.clock < (transaction.beforeState.get(id.client) ?? 0)) continue;
    const split = readSplit(texts, target);

    // Slate may already have opened another transaction in an observer. Wait
    // until it closes so this repair has its own untracked origin.
    if (split) manager.doc.once('afterAllTransactions', () => applySplit(sharedRoot, manager, split));
  }
}
