import { Editor, Operation, Point } from 'slate';
import * as Y from 'yjs';

import { YBlock, YjsEditorKey, YMeta, YSharedRoot, YTextMap } from '@/application/types';

// A break immediately after typing at the start of an existing paragraph
// creates a line above it. Anchor to the first existing character so a
// coincidentally equal offset in a different or replaced text cannot match.
type Prefix = { text: Y.Text; first: Y.RelativePosition; length: number; caret?: Point };
const prefixes = new WeakMap<Editor, Prefix>();

function atBoundary(prefix: Prefix, text: Y.Text, offset: number) {
  return (
    prefix.length === offset &&
    offset < text.length &&
    Y.compareRelativePositions(prefix.first, Y.createRelativePositionFromTypeIndex(text, offset))
  );
}

export function noteInsertion(editor: Editor, text: Y.Text, offset: number, length: number, caret?: Point) {
  if (!length) return;

  if (offset === 0 && text.length > 0) {
    prefixes.set(editor, { text, first: Y.createRelativePositionFromTypeIndex(text, 0), length, caret });
    return;
  }

  const prefix = prefixes.get(editor);

  if (!prefix) return;
  if (atBoundary(prefix, text, offset)) {
    prefix.length += length;
    prefix.caret = caret;
  } else {
    prefixes.delete(editor);
  }
}

export function resetPrefixOnChange(editor: Editor, op: Operation) {
  if (op.type === 'insert_text' || (op.type === 'insert_node' && 'text' in op.node)) return;

  // Inserting a marked leaf moves the selection to its end in a separate Slate operation.
  if (op.type === 'set_selection' && op.newProperties) {
    const { anchor, focus } = op.newProperties;
    const caret = prefixes.get(editor)?.caret;

    if (caret && anchor && focus && Point.equals(anchor, caret) && Point.equals(focus, caret)) return;
  }

  prefixes.delete(editor);
}

// An equal-length replacement or a style change leaves the boundary
// intact, but copying it would detach the peer's Undo from their edit.
export function observePrefix(editor: Editor, event: Y.YTextEvent) {
  const prefix = prefixes.get(editor);

  if (!prefix || prefix.text !== event.target) return;
  const first = event.delta[0];

  if (first && (first.attributes || (first.retain ?? 0) < prefix.length)) prefixes.delete(editor);
}

export function takePrefix(editor: Editor, text: Y.Text, offset: number) {
  const prefix = prefixes.get(editor);

  prefixes.delete(editor);
  return !!prefix && atBoundary(prefix, text, offset);
}

/** Consecutive characters, by the ids Yjs gave them. */
export type Run = { client: number; clock: number; length: number };
export type Marks = Record<string, unknown>;
export type MarkedRun = Run & { marks: Marks };
export type Piece = MarkedRun & { insert: string | object };

/**
 * What another line got from this one. `copy`: everything, as when a line is indented. `split`: the
 * end of its text. `join`: all of its text, behind that of the other line. `above`: a line added
 * in front, optionally taking a freshly typed prefix.
 */
export type MoveKind = 'copy' | 'split' | 'join' | 'above';

/** `text` pairs the characters with their copies. `inFront` was in front of them where the line was split or joined. */
export type Move = { kind: MoveKind; from: string; to: string; text: [Piece, Piece][]; inFront: string };

type IdSet = Y.UndoManager['undoStack'][number]['insertions'];
export const runsOf = ({ clients }: IdSet) =>
  [...clients].flatMap(([client, ranges]) => ranges.map(({ clock, len }): Run => ({ client, clock, length: len })));

export function idSetOf(runs: Run[]): IdSet {
  const clients: IdSet['clients'] = new Map();

  for (const { client, clock, length } of runs) {
    const ranges = clients.get(client) ?? [];

    clients.set(client, ranges);
    ranges.push({ clock, len: length });
  }

  // Yjs looks ids up with a binary search.
  clients.forEach((ranges) => ranges.sort((a, b) => a.clock - b.clock));
  return { clients };
}

type Part<T> = { start: number; length: number; value?: T; offset: number };

/** Finds what is known about a character by its id. */
export class RunMap<T> {
  private readonly clients = new Map<number, (Run & { value: T })[]>();

  constructor(entries: [Run, T][]) {
    for (const [{ client, clock, length }, value] of entries) {
      const runs = this.clients.get(client);

      if (runs) runs.push({ client, clock, length, value });
      else this.clients.set(client, [{ client, clock, length, value }]);
    }

    this.clients.forEach((runs) => runs.sort((a, b) => a.clock - b.clock));
  }

  /** Cuts a run where the values change. `offset` counts from the start of the run a value was given for. */
  cut({ client, clock, length }: Run): Part<T>[] {
    const runs = this.clients.get(client) ?? [];
    const parts: Part<T>[] = [];
    const end = clock + length;
    let index = 0;
    let last = runs.length;

    while (index < last) {
      const middle = (index + last) >> 1;

      if (runs[middle].clock + runs[middle].length <= clock) index = middle + 1;
      else last = middle;
    }

    for (let from = clock; from < end; ) {
      const run = runs[index];
      const known = run && run.clock <= from;
      const to = Math.min(end, known ? run.clock + run.length : run?.clock ?? end);

      parts.push({
        start: from - clock,
        length: to - from,
        ...(known ? { value: run.value, offset: from - run.clock } : { offset: 0 }),
      });
      if (known) index++;
      from = to;
    }

    return parts;
  }
}

/** Tells which characters are among these. The runs can overlap. */
export function setOfRuns(runs: Run[]) {
  const merged: Run[] = [];

  for (const { client, clock, length } of [...runs].sort((a, b) => a.client - b.client || a.clock - b.clock)) {
    const last = merged[merged.length - 1];

    if (last?.client === client && last.clock + last.length >= clock) {
      last.length = Math.max(last.length, clock + length - last.clock);
    } else {
      merged.push({ client, clock, length });
    }
  }

  return new RunMap(merged.map((run): [Run, true] => [run, true]));
}

export function slice<T extends Run>(run: T, start: number, length: number): T {
  const { insert } = run as Partial<Piece>;

  return {
    ...run,
    clock: run.clock + start,
    length,
    ...(typeof insert === 'string' ? { insert: insert.slice(start, start + length) } : {}),
  };
}

/** Where characters are now. Yjs gives text a new id when it restores it, and remembers which. */
export function follow(doc: Y.Doc, run: Run) {
  const found: (Run & { offset: number; deleted: boolean })[] = [];
  let offset = 0;

  const visit = ({ client, clock, length }: Run) => {
    const structs = doc.store.clients.get(client) as (Y.Item | Y.GC)[];
    const end = clock + length;

    for (let index = Y.findIndexSS(structs, clock), from = clock; from < end; index++) {
      const struct = structs[index];
      const inner = from - struct.id.clock;
      const size = Math.min(struct.length - inner, end - from);

      if (struct instanceof Y.Item && struct.redone) {
        visit({ client: struct.redone.client, clock: struct.redone.clock + inner, length: size });
      } else {
        found.push({ client, clock: from, length: size, offset, deleted: struct.deleted });
        offset += size;
      }

      from += size;
    }
  };

  visit(run);
  return found;
}

/** The same text, wherever an undo has restored it. */
export function restoredText(doc: Y.Doc, { _item }: Y.Text) {
  let item = _item;

  while (item?.redone) item = Y.getItem(doc.store, item.redone);
  return item && !item.deleted ? (item.content.getContent()[0] as Y.Text) : undefined;
}

const isVisible = ({ deleted }: Y.Item) => !deleted;

/** The visible characters of a text from `start` to `end`, in order. */
export function piecesOf(text?: Y.Text, start = 0, end = Infinity, isThere = isVisible): Piece[] {
  const pieces: Piece[] = [];
  let marks: Marks = {};
  let index = 0;

  for (let item = text?._start; item && index < end; item = item.right) {
    const { content } = item;

    if (!isThere(item)) continue;
    if (content instanceof Y.ContentFormat) {
      marks = { ...marks, [content.key]: content.value };
      if (content.value === null) delete marks[content.key];
    } else if (item.countable) {
      const from = Math.max(0, start - index);
      const to = Math.min(item.length, end - index);
      const insert = content instanceof Y.ContentString ? content.str : content.getContent()[0];

      if (from < to) pieces.push(slice({ ...item.id, length: item.length, insert, marks }, from, to - from));
      index += item.length;
    }
  }

  return pieces;
}

export const lengthOf = (runs: Run[]) => runs.reduce((length, run) => length + run.length, 0);
export const stringOf = (pieces: Piece[]) =>
  pieces.map(({ insert }) => (typeof insert === 'string' ? insert : '')).join('');

/** What a transaction has written in each text, in the order it was written. */
export function writtenBy({ doc, beforeState, afterState }: Y.Transaction) {
  const texts = new Map<Y.Text, Piece[]>();

  afterState.forEach((end, client) => {
    const start = beforeState.get(client) ?? 0;
    const structs = doc.store.clients.get(client) ?? [];

    for (let index = start < end ? Y.findIndexSS(structs, start) : Infinity; index < structs.length; index++) {
      const struct = structs[index];

      if (!(struct instanceof Y.Item) || !(struct.content instanceof Y.ContentString)) continue;
      const text = struct.parent as unknown as Y.Text;
      const pieces = texts.get(text) ?? [];

      texts.set(text, pieces);
      pieces.push({ ...struct.id, length: struct.length, insert: struct.content.str, marks: {} });
    }
  });
  return texts;
}

/** Pairs characters with their copies, which are in the same order. */
export function pair(sources: Piece[], copies: Piece[]) {
  const pairs: [Piece, Piece][] = [];

  for (let [i, j, source, copy] = [0, 0, sources[0], copies[0]]; source && copy; ) {
    const length = Math.min(source.length, copy.length);

    pairs.push([slice(source, 0, length), slice(copy, 0, length)]);
    source = source.length > length ? slice(source, length, source.length - length) : sources[++i];
    copy = copy.length > length ? slice(copy, length, copy.length - length) : copies[++j];
  }

  return pairs;
}

// Splitting a Y.Text copies one side into a new text with fresh character IDs.
// Leave a correspondence for a peer who edited that side before receiving the
// split. The attribute is invisible to the rendered delta and contains no text.
export const splitKey = 'af:split';

function recordSplit(kind: MoveKind, texts: YTextMap | undefined, sourceId: string, targetId: string, pairs: Move['text']) {
  if (!pairs.length || (kind !== 'above' && kind !== 'split')) return;
  const source = texts?.get(sourceId)?._item;
  const target = texts?.get(targetId);
  const copy = target?._item;

  if (!source || !target || !copy) return;
  target.setAttribute(
    splitKey,
    JSON.stringify([
      kind,
      sourceId,
      source.id.client,
      source.id.clock,
      copy.id.client,
      copy.id.clock,
      pairs.map(([a, b]) => [a.client, a.clock, b.client, b.clock, a.length]),
    ])
  );
}

type ChangedTypes = Y.Transaction['changedParentTypes'];

const recorded = new WeakMap<Y.Doc, { changed: ChangedTypes; moves: Move[] }>();

/**
 * Tells the history that a line's text, from an offset on, now is in another line too.
 * Call it once the copy is there and before the original is deleted.
 */
export function recordMove(
  sharedRoot: YSharedRoot,
  kind: MoveKind,
  from: YBlock | undefined,
  to: YBlock | undefined,
  fromOffset = 0,
  toOffset = 0
) {
  // A document can list a line that it does not have.
  if (!from || !to) return;
  const { doc } = sharedRoot;
  const meta = sharedRoot.get(YjsEditorKey.document)?.get(YjsEditorKey.meta) as YMeta | undefined;
  const texts = meta?.get(YjsEditorKey.text_map) as YTextMap | undefined;
  const read = (block: YBlock, start: number, end?: number) =>
    piecesOf(texts?.get(block.get(YjsEditorKey.block_external_id)), start, end);
  const copies = read(to, toOffset);
  let sources = read(from, fromOffset, kind === 'above' ? lengthOf(copies) : undefined);

  // Joining lines leaves out what is not text.
  if (lengthOf(sources) !== lengthOf(copies)) sources = sources.filter(({ insert }) => typeof insert === 'string');

  doc?.transact(({ changedParentTypes: changed }) => {
    if (recorded.get(doc)?.changed !== changed) recorded.set(doc, { changed, moves: [] });
    const text = lengthOf(sources) === lengthOf(copies) ? pair(sources, copies) : [];

    recordSplit(kind, texts, from.get(YjsEditorKey.block_external_id), to.get(YjsEditorKey.block_external_id), text);
    recorded.get(doc)?.moves.push({
      kind,
      from: from.get(YjsEditorKey.block_id),
      to: to.get(YjsEditorKey.block_id),
      text,
      inFront: stringOf(kind === 'join' ? read(to, 0, toOffset) : read(from, 0, fromOffset)),
    });
  });
}

/** What a transaction has moved. History events tell which one they are about by the types it changed. */
export function recordedMoves(doc: Y.Doc, changed?: ChangedTypes) {
  const latest = recorded.get(doc);

  return latest && latest.changed === changed ? latest.moves : [];
}

/** The line that has everything of this one now, when the current transaction has moved it. */
export const latestCopyOf = (doc: Y.Doc, id: string) =>
  recordedMoves(doc, doc._transaction?.changedParentTypes).reduce(
    (latest, { from, to }) => (from === latest ? to : latest),
    id
  );
