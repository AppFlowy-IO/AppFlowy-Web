/**
 * Splitting, joining and moving lines copies their text and deletes the original, because Yjs cannot
 * move text to another line. Undoing such a step deletes the copy with everything a collaborator has
 * added to it, or after a join leaves that on the wrong line, and brings back everything they have
 * removed.
 *
 * So a history step remembers what it copied. When someone else has changed that since, an undo or
 * redo of the step ends with a correction: what others typed in the copy stays behind the character in
 * front of it, what they nested in a moved line goes along with it, and what they removed stays
 * removed. The correction is part of the step, so the next undo or redo reverts both. Yjs alone makes
 * every other step, once it can find what an earlier undo has restored (`followRestored`,
 * `prepareRestored`).
 *
 * Others can have removed or restored a line that a step needs, or have written something it has no
 * place for (`canReturn`), or have moved something into what it would delete (`deletesMoved`). Then
 * all it has moved stays where it is, for good. The step only gives back what it has deleted itself
 * and takes away what it has typed (`leaveOutMoves`), and is skipped when it has nothing to give back.
 *
 * The text that Yjs brings back stays where Yjs puts it, in front of what others typed at the end of
 * that line. Moved again, it would be out of reach for the user's earlier steps.
 *
 * Written for Yjs 14.0.0-1. When upgrading, check what this and the files it uses need from its
 * internals: the id sets of a history item, `redone`, the `undoing` and `redoing` flags of the
 * manager, the `_start`, `_map` and `_item` of a type, the `_transaction` of a document, that a
 * history event has the very `changedParentTypes` of its transaction, that `beforeObserverCalls`
 * comes after the changes of a step and before Yjs merges anything, and that what a transaction has
 * removed is still there in `afterTransaction`.
 */
import * as Y from 'yjs';

import { isEmbedBlockTypes } from '@/application/slate-yjs/command/const';
import { BlockType, YBlock, YBlocks, YjsEditorKey, YMeta, YSharedRoot, YTextMap } from '@/application/types';

import {
  follow,
  MarkedRun,
  Move,
  Piece,
  piecesOf,
  recordedMoves,
  restoredText,
  Run,
  RunMap,
  setOfRuns,
  slice,
  stringOf,
  writtenBy,
} from './moved-text';
import {
  applyPeerEdits,
  haveWhole,
  Joined,
  joins,
  live,
  marked,
  MIN_LENGTH,
  Moves,
  opposite,
  parentsOf,
  PeerEdits,
  presentLines,
  readPeerEdits,
  Side,
  sides,
  textAt,
  textOf,
} from './peer-edits';
import { getBlock, getDocument } from './yjs';

type StackItem = Y.UndoManager['undoStack'][number];
type IdSet = StackItem['insertions'];
type ObserverCounts = WeakMap<Y.UndoManager, number>;
type CapturedStep = { latest?: { direction: 'undo' | 'redo'; item: StackItem; seen?: ObserverCounts } };

const observers = new WeakMap<Y.UndoManager, ObserverCounts>();
const captures = new WeakMap<StackItem, CapturedStep>();
const capturesByChange = new WeakMap<Y.Transaction['changedParentTypes'], Map<CapturedStep | undefined, CapturedStep>>();
const META_KEY = 'moves';
/** The `outsideEditsSeen` of any step, also of one that has moved nothing. */
const SEEN_KEY = 'outsideEditsSeen';
const movesOf = (item: StackItem) => item.meta.get(META_KEY) as Moves | undefined;
const noMoves = (): Moves => ({ text: [], lines: [], knownText: [], parents: new Set(), outsideEditsSeen: 0 });
const runsOf = ({ clients }: IdSet) =>
  [...clients].flatMap(([client, ranges]) => ranges.map(({ clock, len }): Run => ({ client, clock, length: len })));

function idSetOf(runs: Run[]): IdSet {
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

/**
 * What others have done: how many changes, and with the number of the change the blocks they have
 * added, those their undo has restored, and the texts they have changed. `sources`: for a line they
 * have split off or moved, the one it comes from. `joined`: the text they have joined to a line, or
 * that a correction has brought there. `removed`: the characters that do not come back when this user
 * goes on to earlier steps. `lost`: the text that has gone with a line, by the id of its block.
 * `justLost`: the lines that went last.
 */
type OutsideEdits = Record<'added' | 'restored', Map<string, number>> & {
  count: number;
  written: Map<Y.Text, number>;
  sources: Map<string, string>;
  joined: Joined[];
  removed: Run[];
  lost: Map<string, Piece[]>;
  justLost: Set<string>;
};
const outsideEdits = new WeakMap<Y.UndoManager, OutsideEdits>();

function outsideEditsOf(undoManager: Y.UndoManager) {
  const outside: OutsideEdits = outsideEdits.get(undoManager) ?? {
    count: 0,
    added: new Map(),
    restored: new Map(),
    written: new Map(),
    sources: new Map(),
    joined: [],
    removed: [],
    lost: new Map(),
    justLost: new Set(),
  };

  outsideEdits.set(undoManager, outside);
  return outside;
}

function noteBlock(undoManager: Y.UndoManager, id: string, kind: 'added' | 'restored' = 'added') {
  const outside = outsideEditsOf(undoManager);

  outside[kind].set(id, outside.count++);
}

function noteRemoved(undoManager: Y.UndoManager, runs: Run[]) {
  const { removed } = outsideEditsOf(undoManager);

  runs.forEach((run) => removed.push(run));
}

/** To the steps that are left, a line that a step has copied and not taken back is like one that others have added. */
function noteCopy(undoManager: Y.UndoManager, from: string, to: string) {
  noteBlock(undoManager, to);
  outsideEditsOf(undoManager).sources.set(to, from);
}

/** The lines that a line was split off or copied from, the nearest one first. */
function originsOf(undoManager: Y.UndoManager, id: string) {
  const { sources } = outsideEditsOf(undoManager);
  const passed = new Set([id]);

  // Undo and redo can have copied a line back and forth.
  for (let origin = sources.get(id); origin && !passed.has(origin); origin = sources.get(origin)) passed.add(origin);
  return [...passed].slice(1);
}

/** Adds what has been copied from one side to the other. A copy of a copy leads back to the first original. */
function addMoves(doc: Y.Doc, moves: Moves, added: Move[], from: Side) {
  const to = opposite(from);
  const text = added.flatMap((move) => move.text);
  const origins = new RunMap([
    ...moves.text.flatMap((both) =>
      follow(doc, both[to]).map((run): [Run, MarkedRun] => [run, slice(both[from], run.offset, run.length)])
    ),
    ...text.map(([source, copy]): [Run, MarkedRun] => [copy, source]),
  ]);
  const firstOf = (run: MarkedRun): MarkedRun[] =>
    origins
      .cut(run)
      .flatMap(({ start, length, value, offset }) =>
        value ? firstOf(slice(value, offset, length)) : [slice(run, start, length)]
      );

  for (const [source, copy] of text) {
    let start = 0;

    for (const origin of firstOf(source)) {
      moves.text.push(sides(from, marked(origin), marked(slice(copy, start, origin.length))));
      start += origin.length;
    }
  }

  for (const { kind, from: source, to: copy, inFront } of added) {
    const earlier = moves.lines
      .filter((line) => line[to] === source && (kind !== 'above' || line.kind !== 'join'))
      .map((line) => ({ ...line, [to]: copy, kind: line.kind === 'copy' ? kind : line.kind }));

    moves.lines.push(
      { ...sides(from, source, copy), kind, inFront },
      ...earlier.filter(({ before, after }) => before !== after)
    );
  }
}

/** Takes the document as it is now for the step's own result. */
function rememberResult(sharedRoot: YSharedRoot, undoManager: Y.UndoManager, moves: Moves, side: Side) {
  const { doc } = undoManager;
  const other = opposite(side);
  const copies = new RunMap(
    moves.text.flatMap((both) =>
      follow(doc, both[side]).map((run): [Run, MarkedRun] => [run, slice(both[other], run.offset, run.length)])
    )
  );

  moves.text = [];
  moves.knownText = [];
  moves.parents = new Set();
  moves.outsideEditsSeen = outsideEditsOf(undoManager).count;

  for (const id of presentLines(sharedRoot, moves)) {
    moves.parents.add(getBlock(id, sharedRoot).get(YjsEditorKey.block_parent));
    for (const piece of piecesOf(textOf(sharedRoot, id))) {
      const { client, clock, length } = piece;

      moves.knownText.push({ client, clock, length });
      for (const { start, length, value, offset } of copies.cut(piece)) {
        if (value) moves.text.push(sides(side, marked(slice(piece, start, length)), slice(value, offset, length)));
      }
    }
  }
}

/** Gives moved text the formatting it had before the step, which may have changed that first. */
function withEarlierMarks(doc: Y.Doc, moves: Move[], { insertions, deletions }: StackItem) {
  const wasThere = ({ id, deleted }: Y.Item) => !Y.isDeleted(insertions, id) && (!deleted || Y.isDeleted(deletions, id));
  const texts = new Set(moves.flatMap(({ text }) => text.map(([source]) => textAt(doc, source))));
  const before = new RunMap(
    [...texts].flatMap((text) => piecesOf(text, 0, Infinity, wasThere).map((piece): [Run, Piece] => [piece, piece]))
  );

  return moves.map((move) => ({
    ...move,
    text: move.text.flatMap(([source, copy]) =>
      before
        .cut(source)
        .map(({ start, length, value = source }): Move['text'][number] => [
          { ...slice(source, start, length), marks: value.marks },
          slice(copy, start, length),
        ])
    ),
  }));
}

/**
 * Attaches the moves recorded by the transaction behind a history event.
 * Typing on right after Enter extends the same step, so this runs again for it.
 */
export function attachMoves(
  sharedRoot: YSharedRoot,
  undoManager: Y.UndoManager,
  item: StackItem,
  changedParentTypes: Y.Transaction['changedParentTypes']
) {
  const { doc } = undoManager;

  // All editors on one document receive the same transaction, but their
  // capture windows can differ. Share the inverse only between steps built
  // from the same sequence of transactions.
  if (!undoManager.undoing && !undoManager.redoing) {
    const groups = capturesByChange.get(changedParentTypes) ?? new Map<CapturedStep | undefined, CapturedStep>();
    const previous = captures.get(item);
    const group = groups.get(previous) ?? {};

    groups.set(previous, group);
    capturesByChange.set(changedParentTypes, groups);
    captures.set(item, group);
  }

  item.meta.set(SEEN_KEY, outsideEditsOf(undoManager).count);
  // A duplicate leaves the original in place, so it moves nothing.
  const added = recordedMoves(doc, changedParentTypes).filter(
    ({ kind, from }) => kind !== 'copy' || !getBlock(from, sharedRoot)
  );
  const moves = movesOf(item) ?? noMoves();

  if (!added.length && !movesOf(item)) return;
  addMoves(doc, moves, withEarlierMarks(doc, added, item), 'before');
  const blocks = getDocument(sharedRoot).get(YjsEditorKey.blocks) as YBlocks;

  // Quick changes make one step. It can remove a line again, as Enter and Backspace do, or move one it has added.
  moves.lines = moves.lines.filter(
    ({ before, after }) =>
      getBlock(after, sharedRoot) && !Y.isDeleted(item.insertions, (blocks._map.get(before) as Y.Item).id)
  );
  rememberResult(sharedRoot, undoManager, moves, 'after');
  item.meta.set(META_KEY, moves);
}

/** The last value a map had for a key, also when that has just been removed. */
const lastValue = (map: Y.Map<unknown> | undefined, key: string) => map?._map.get(key)?.content.getContent()[0];
const blockValue = (blocks: YBlocks, id: string, key: YjsEditorKey) =>
  lastValue(lastValue(blocks, id) as YBlock | undefined, key) as string | undefined;

/** The text of a line that a transaction has just removed. Yjs still has it then. */
function removedText(sharedRoot: YSharedRoot, { beforeState, deleteSet }: Y.Transaction, id: string) {
  const document = getDocument(sharedRoot);
  const blocks = document.get(YjsEditorKey.blocks) as YBlocks;
  const texts = (document.get(YjsEditorKey.meta) as YMeta).get(YjsEditorKey.text_map) as YTextMap;
  const textId = blockValue(blocks, id, YjsEditorKey.block_external_id);
  const wasThere = ({ id, deleted }: Y.Item) =>
    id.clock < (beforeState.get(id.client) ?? 0) && (!deleted || Y.isDeleted(deleteSet, id));

  return piecesOf(lastValue(texts, textId as string) as Y.Text | undefined, 0, Infinity, wasThere);
}

/** What a transaction has taken out of lines that are still there, each with the id of the line. */
function cutText(blocks: YBlocks, { changed, deleteSet }: Y.Transaction) {
  const isCut = ({ id, deleted }: Y.Item) => deleted && Y.isDeleted(deleteSet, id);
  const cut = new Map<string, string>();

  for (const text of changed.keys() as Iterable<unknown>) {
    if (!(text instanceof Y.Text) || !text._item?.parentSub) continue;
    const pieces = piecesOf(text, 0, Infinity, isCut);

    if (pieces.length) cut.set(text._item.parentSub, stringOf(pieces));
  }

  if (!cut.size) return [];
  return [...blocks.entries()].flatMap(([id, block]): [string, string][] => {
    const text = cut.get(block.get(YjsEditorKey.block_external_id));

    return text ? [[text, id]] : [];
  });
}

/** Whether a text includes a line. One of a few characters can be in the middle of a word by chance. */
function includesLine(text: string, line: string) {
  if (!line || line.length >= MIN_LENGTH) return text.includes(line);
  const isWord = (character: string) => /[\p{L}\p{N}]/u.test(character);

  return text
    .split(line)
    .some((part, index, parts) => index > 0 && !isWord(parts[index - 1].slice(-1)) && !isWord(part.slice(0, 1)));
}

/** Notes the lines that others have added, split off, moved, joined, restored or removed. */
function noteChangedLines(
  sharedRoot: YSharedRoot,
  undoManager: Y.UndoManager,
  transaction: Y.Transaction,
  texts: Map<Y.Text, Piece[]>
) {
  const blocks = getDocument(sharedRoot)?.get(YjsEditorKey.blocks) as YBlocks | undefined;

  if (!blocks) return;
  const outside = outsideEditsOf(undoManager);
  const { sources, joined, lost, justLost } = outside;
  const ids = [...(transaction.changed.get(blocks as unknown as Y.AbstractType<Y.YEvent>) ?? [])] as string[];
  const changed = [...texts.keys()].map(String);
  const writers = new Set([...texts.values()].flat().map(({ client }) => client));
  const written = new Map<string, Piece[]>();

  texts.forEach((pieces) => {
    const text = stringOf(pieces);
    const same = written.get(text);

    if (same) same.push(...pieces);
    else written.set(text, [...pieces]);
  });

  /** Looks for the text of a line that has gone in what has been written. */
  const isElsewhere = (line: string, id: string) => {
    // Moved lines are there as they were, which is found at once.
    const found = written.get(line) ?? [...written].find(([text]) => includesLine(text, line))?.[1];

    if (line && found) joined.push(...found.map((run): Joined => [run, id]));
    return Boolean(found);
  };

  /** When someone undoes adding a line, what they had written in it goes away, and the rest to another line. */
  const isUndone = (pieces: Piece[], id: string) => {
    const rest = stringOf(pieces.filter(({ client }) => !writers.has(client)));

    return Boolean(rest) && writers.has((blocks._map.get(id) as Y.Item).id.client) && isElsewhere(rest, id);
  };

  lost.forEach((pieces, id) => {
    const line = stringOf(pieces);
    const isLong = line.length >= MIN_LENGTH;
    // Their undo can bring a line back, in two parts when this user had added something to it.
    const isBack = (isLong || blocks.has(id)) && changed.some((text) => text.includes(line));

    // An undo comes as two changes, and only the second one writes the text that goes to another line.
    if (isBack || (justLost.has(id) && isUndone(pieces, id))) lost.delete(id);
  });
  outside.justLost = new Set();
  const added = ids.filter((id) => blocks.has(id));
  /** The text that has been taken out of a line, or away with it, and is in another one now. */
  const taken = new Map(added.length ? cutText(blocks, transaction) : []);
  const embeds = new Map<string, string>();
  /** Tells an image from others, say, which has no text to find it by. */
  const embedOf = (id: string) => {
    const [type, data] = [YjsEditorKey.block_type, YjsEditorKey.block_data].map((key) => blockValue(blocks, id, key));

    return isEmbedBlockTypes(type as BlockType) ? `${type} ${data}` : '';
  };

  for (const id of ids) {
    if (blocks.has(id)) continue;
    const pieces = removedText(sharedRoot, transaction, id);
    const line = stringOf(pieces);

    embeds.set(embedOf(id), id);
    // To move a line, or to join it to another one, others write its text somewhere else and remove it in one go.
    if (isElsewhere(line, id) || isUndone(pieces, id)) {
      if (line) taken.set(line, id);
    } else {
      lost.set(id, pieces);
      outside.justLost.add(id);
    }
  }

  for (const id of added) {
    const text = stringOf(texts.get(textOf(sharedRoot, id)) ?? []);
    const embed = embedOf(id);
    const isRestored = Boolean(blocks._map.get(id)?.left);
    let source = embed ? embeds.get(embed) : undefined;

    if (text) source = taken.get(text) ?? [...taken].find(([part]) => text.includes(part) || part.includes(text))?.[1];
    noteBlock(undoManager, id, isRestored ? 'restored' : 'added');
    if (source && !isRestored) sources.set(id, source);
  }
}

/**
 * Call for every transaction. What the history does not track, the edits of others and also this
 * user's comments, has to outlive an undo.
 */
export function noteOutsideEdits(sharedRoot: YSharedRoot, undoManager: Y.UndoManager, transaction: Y.Transaction) {
  const { undoStack, redoStack } = undoManager;

  if (undoManager.trackedOrigins.has(transaction.origin) || !transaction.changed.size) return;
  if (!undoStack.length && !redoStack.length) return;
  if (transaction.origin instanceof Y.UndoManager) {
    // Each editor counts outside edits starting when it opened. Keep its own
    // count for when it follows the other editor's inverse of this step.
    const seen = observers.get(transaction.origin) ?? new WeakMap<Y.UndoManager, number>();

    seen.set(undoManager, outsideEditsOf(undoManager).count);
    observers.set(transaction.origin, seen);
    // As in that editor. Yjs could not take a later change back together with one that has been undone.
    undoManager.stopCapturing();
    return;
  }

  const outside = outsideEditsOf(undoManager);
  const texts = writtenBy(transaction);

  texts.forEach((_, text) => outside.written.set(text, outside.count));
  outside.count++;
  noteRemoved(undoManager, runsOf(transaction.deleteSet));
  noteChangedLines(sharedRoot, undoManager, transaction, texts);
  // Moving the same text again has to be a new step, or what others typed in it would count as part of this one.
  if (undoStack.length && movesOf(undoStack[undoStack.length - 1])) undoManager.stopCapturing();
}

function mergeIds(target: IdSet, source: IdSet) {
  source.clients.forEach((ranges, client) => {
    // Yjs looks ids up with a binary search, so keep every client's ranges sorted.
    target.clients.set(
      client,
      [...(target.clients.get(client) ?? []), ...ranges].sort((a, b) => a.clock - b.clock)
    );
  });
}

/** Makes one step of all that a stack has got since it had `size` items. */
function joinItems(stack: StackItem[], size: number, meta: StackItem['meta']) {
  const [item, ...others] = stack.splice(size);

  for (const { insertions, deletions } of others) {
    mergeIds(item.insertions, insertions);
    mergeIds(item.deletions, deletions);
  }

  item.meta = meta;
  stack.push(item);
}

/**
 * Points a step at the text it inserted, wherever an undo has restored it.
 * Yjs follows only the start of such text and then deletes the whole item found
 * there, which by now can include what a collaborator typed next to it.
 */
function followRestored(doc: Y.Doc, { insertions }: StackItem) {
  insertions.clients = idSetOf(runsOf(insertions).flatMap((run) => follow(doc, run))).clients;
}

/**
 * To bring something back into a line that has been restored, Yjs looks for what was next to it, and
 * goes on from deleted text to where an undo has put that.
 * - It follows only the start of restored text. When that has been split since, by what was typed or
 *   formatted in it, cutting the original in the same places leads to the end of it.
 * - Text restored in the same line is there itself, maybe on the other side of its original. So the
 *   way to it is hidden until Yjs has made the step.
 */
function prepareRestored(doc: Y.Doc, { deletions }: StackItem) {
  const texts = new Set<Y.AbstractType<unknown>>();
  const cuts: Run[] = [];
  const hidden = new Map<Y.Item, Y.ID>();

  doc.transact((transaction) => {
    Y.iterateDeletedStructs(transaction, deletions, (struct) => {
      const text = struct instanceof Y.Item ? (struct.parent as Y.AbstractType<unknown>) : undefined;

      // Yjs puts text back where it was when the line is still there.
      if (text?._item?.deleted) texts.add(text);
    });

    for (const text of texts) {
      for (let item = text._start; item; item = item.right) {
        const { id, length, redone } = item;

        if (!redone) continue;
        if (Y.getItem(doc.store, redone).parent !== text) {
          const { client, clock } = id;

          follow(doc, { client, clock, length }).forEach((part) =>
            cuts.push({ client, clock: clock + part.offset, length: part.length })
          );
        } else if (!Y.isDeleted(deletions, id)) {
          // Without the way to it, Yjs would restore what this step has deleted once more.
          hidden.set(item, redone);
        }
      }
    }

    Y.iterateDeletedStructs(transaction, idSetOf(cuts), () => undefined);
  });

  hidden.forEach((_, item) => (item.redone = null));
  // Yjs has made the step by then, and has not merged anything yet.
  doc.once('beforeObserverCalls', () => hidden.forEach((redone, item) => (item.redone = redone)));
}

/** What a set of ids stands for, item by item, without the runs that are left out. */
function itemsOf(doc: Y.Doc, ids: IdSet, leftOut: Run[] = []) {
  const known = setOfRuns(leftOut);
  const items: { item: Y.Item; run: Run; start: number }[] = [];

  doc.transact((transaction) =>
    Y.iterateDeletedStructs(transaction, ids, (item) => {
      if (!(item instanceof Y.Item)) return;
      for (const { start, length, value } of known.cut({ ...item.id, length: item.length })) {
        if (!value) items.push({ item, run: { ...item.id, clock: item.id.clock + start, length }, start });
      }
    })
  );
  return items;
}

/** The lines that Yjs brings back with a step. It does not restore what the step has both added and deleted. */
function linesOf(doc: Y.Doc, blocks: YBlocks, { insertions, deletions }: StackItem) {
  return itemsOf(doc, deletions, runsOf(insertions)).flatMap(({ item }) =>
    item.parent === (blocks as unknown) ? [item.parentSub as string] : []
  );
}

/** Where Yjs puts a line back with this step: the first one on the way up that the step does not bring back itself. */
function placeOf(blocks: YBlocks, step: StackItem, id: string) {
  const passed = new Set<string>();
  const isBroughtBack = (entry?: Y.Item) => entry?.deleted && Y.isDeleted(step.deletions, entry.id);
  let line: string | undefined = id;

  // Two others can have nested two lines in each other at the same moment.
  while (line && !passed.has(line) && isBroughtBack(blocks._map.get(line))) {
    passed.add(line);
    line = blockValue(blocks, line, YjsEditorKey.block_parent);
  }

  return line;
}

/** Whether others have removed a line and restored it since. To Yjs that is a new one, and it still looks for the old one. */
const isRestoredSince = (undoManager: Y.UndoManager, id: string, outsideEditsSeen: number) =>
  (outsideEditsOf(undoManager).restored.get(id) ?? -1) >= outsideEditsSeen;

/** Whether a line is there after this step, in a place where Yjs can put something. */
function canRestore(blocks: YBlocks, undoManager: Y.UndoManager, step: StackItem, id: string, outsideEditsSeen: number) {
  const place = placeOf(blocks, step, id);

  return place !== undefined && blocks.has(place) && !isRestoredSince(undoManager, place, outsideEditsSeen);
}

/** Whether a step can bring back what it moved. */
function canReturn(
  sharedRoot: YSharedRoot,
  undoManager: Y.UndoManager,
  step: StackItem,
  moves: Moves,
  edits: PeerEdits,
  from: Side
) {
  const { doc } = undoManager;
  const { lines, isNew } = edits;
  const blocks = getDocument(sharedRoot).get(YjsEditorKey.blocks) as YBlocks;
  const { lost } = outsideEditsOf(undoManager);
  const isRemoved = (id: string) => Y.isDeleted(step.insertions, (blocks._map.get(id) as Y.Item).id);
  const isRestored = (id: string) => isRestoredSince(undoManager, id, moves.outsideEditsSeen);
  const returns = (id: string) => canRestore(blocks, undoManager, step, id, moves.outsideEditsSeen);

  // Others can also have changed something since the moves were left out.
  if (moves.isPartial) return linesOf(doc, blocks, step).every(returns);
  return moves.lines.every((line) => {
    const id = line[from];
    const other = line[opposite(from)];
    const now = lines.get(id);
    const pieces = edits.texts.get(id) ?? [];
    const moved = pieces.filter(({ copy }) => copy);
    const isTyped = pieces.some(({ known }) => !known);

    // This line has gone, but the other one can come back. In one that others have restored it would be in no list.
    if (!now) {
      const place = placeOf(blocks, step, other);

      return !place || place === other || !isRestored(place);
    }

    // They have gone on writing in the blank line this user added.
    if (line.kind === 'above' && from === 'after' && isTyped && now.added.length) return false;
    // What this step gives back to the other line would be there twice, unless it is missing in this one.
    if (line.kind !== 'above' && isRestored(id)) return joins(line, opposite(from)) && lost.has(id);
    const isWrittenIn = isTyped || now.children.some(isNew);

    if (line.isBroken ? !isWrittenIn || !isRemoved(id) : returns(other)) return true;
    // This line can have replaced several others, as Enter does with a selection. These texts can still come back.
    const others = moves.lines
      .filter((next) => next[from] === id && !next.isBroken && returns(next[opposite(from)]))
      .map((next) => blockValue(blocks, next[opposite(from)], YjsEditorKey.block_external_id));
    const isFromOthers = ({ copy }: { copy?: Run }) =>
      others.some((text) => copy && text === textAt(doc, copy)._item?.parentSub);

    // What they have written here can go to any of these.
    if (line.isBroken) return others.length > 0;
    if (others.length && moved.every(isFromOthers)) return true;
    if (!joins(line, from)) return false;
    // What they have written in an empty line can go to the other one.
    if (isWrittenIn) return !moved.length && Boolean(getBlock(other, sharedRoot));
    // Without the other line, the text of this one would be lost, unless they have it there already.
    return !moved.length || haveWhole(edits, line, moved);
  });
}

/**
 * Whether a step would delete a line that others have moved into something it added, or text they have
 * joined to that. Undoing an earlier move of the line leaves it there, so nothing would bring it back.
 * What they have only typed or added there goes with it, as with Yjs alone, unless the moves of the step
 * have been left out.
 */
function deletesMoved(
  sharedRoot: YSharedRoot,
  undoManager: Y.UndoManager,
  { insertions }: StackItem,
  from: Side,
  moves?: Moves,
  edits?: PeerEdits
) {
  const { doc } = undoManager;
  const { added, sources, joined } = outsideEditsOf(undoManager);
  const blocks = getDocument(sharedRoot).get(YjsEditorKey.blocks) as YBlocks;
  // What is nested in the lines that the step moves, or next to them, goes along with them.
  const safe = new Set(moves && presentLines(sharedRoot, moves));

  edits?.lines.forEach((line) => [...line.added, ...line.above].forEach((id) => safe.add(id)));
  const isInserted = (id: string) => blocks._map.has(id) && Y.isDeleted(insertions, (blocks._map.get(id) as Y.Item).id);
  const isDeleted = (id: string) => {
    const last = [id, ...parentsOf(sharedRoot, id)].find((line) => safe.has(line) || isInserted(line));

    return last !== undefined && !safe.has(last);
  };

  // A pasted list, say, can be undone after others have changed the order of its lines.
  const isFromElsewhere = (id: string) => {
    const own = [id, ...originsOf(undoManager, id)].find(isInserted);

    return !own || Boolean(moves?.lines.some((line) => line[from] === own));
  };

  const isMoved = (id: string) =>
    (sources.has(id) && isFromElsewhere(id)) ||
    // The step takes the lines out of a column, which goes away then. New ones are not to go with it.
    (edits?.isNew(id) && (moves?.isPartial || moves?.parents.has(parentsOf(sharedRoot, id)[0])));

  // Most of what a long session has noted is gone again, which is quick to see.
  if ([...new Set([...added.keys(), ...sources.keys()])].some((id) => blocks.has(id) && isMoved(id) && isDeleted(id))) {
    return true;
  }

  const texts = new Set(
    joined.flatMap(([run, id]) => {
      const now = live(doc, run);

      return now.length && isFromElsewhere(id) ? now.map((part) => textAt(doc, part)) : [];
    })
  );

  // Without its moves, a step has no line that what others have written could go along to.
  if (moves?.isPartial) edits?.written().forEach((text) => texts.add(text));

  return texts.size > 0 && [...blocks.keys()].some((id) => texts.has(textOf(sharedRoot, id)) && isDeleted(id));
}

/**
 * Leaves out of a step what it has moved. What it has deleted, such as the lines of a selection, can
 * still come back then, and what it has typed can go. Returns false when nothing would come back.
 */
function leaveOutMoves(sharedRoot: YSharedRoot, undoManager: Y.UndoManager, step: StackItem, from: Side, moves?: Moves) {
  const { doc } = undoManager;
  const blocks = getDocument(sharedRoot).get(YjsEditorKey.blocks) as YBlocks;
  const [copies, originals] = [from, opposite(from)].map(
    (side) => moves?.text.flatMap((both) => follow(doc, both[side])) ?? []
  );
  const copied = new Set(moves?.lines.flatMap((line) => (line.kind === 'copy' ? [line[opposite(from)]] : [])));
  const returns = (id: string) =>
    canRestore(blocks, undoManager, step, id, moves?.outsideEditsSeen ?? (step.meta.get(SEEN_KEY) as number));
  const [textIdOf, childrenIdOf, parentOf, typeOf] = [
    YjsEditorKey.block_external_id,
    YjsEditorKey.block_children,
    YjsEditorKey.block_parent,
    YjsEditorKey.block_type,
  ].map((key) => (id: string) => blockValue(blocks, id, key));
  const isText = ({ parent, countable }: Y.Item) => countable && parent instanceof Y.Text;
  const textIdsOf = (moved: Run[]) =>
    new Set(itemsOf(doc, idSetOf(moved)).map(({ item }) => (item.parent as Y.Text)._item?.parentSub));
  const [targets, emptied] = [copies, originals].map(textIdsOf);
  const deleted = itemsOf(doc, step.deletions, [...originals, ...runsOf(step.insertions)]);
  const lines = new Set(linesOf(doc, blocks, step));
  const texts = new Set(deleted.flatMap(({ item }) => (isText(item) ? [item.parent as unknown as Y.Text] : [])));
  const textIds = new Set([...texts].map(({ _item }) => _item?.parentSub));
  /** The lines that come back with something in them, and what they are nested in. */
  const own = new Set<string>();

  for (const line of lines) {
    // The type is gone when others have changed it while this user removed the line.
    const type = typeOf(line) as BlockType | undefined;
    const isEmbed = type && isEmbedBlockTypes(type) && ![BlockType.ColumnsBlock, BlockType.ColumnBlock].includes(type);
    const isOwn = textIds.has(textIdOf(line)) || (isEmbed && !copied.has(line));

    if (!isOwn || !returns(line)) continue;
    for (let id: string | undefined = line; id && !own.has(id); id = parentOf(id)) own.add(id);
  }

  if (!own.size && ![...texts].some((text) => restoredText(doc, text))) return false;
  /** Whether a blank line stays away, because the step has moved it, or because what it was nested in does. */
  const staysAway = (id?: string): boolean =>
    id !== undefined &&
    lines.has(id) &&
    !own.has(id) &&
    (copied.has(id) ||
      emptied.has(textIdOf(id)) ||
      // Columns are only there for the lines in them.
      typeOf(id) === BlockType.ColumnsBlock ||
      !returns(id) ||
      staysAway(parentOf(id)));
  const leftOut = new Set([...lines].filter(staysAway).flatMap((id) => [id, textIdOf(id), childrenIdOf(id)]));

  // A line without moved text that the step has added keeps what was typed in it, or it would stay there as a blank one.
  const isTyped = (item: Y.Item) => {
    const text = isText(item) && (item.parent as Y.Text)._item;

    return text && (!Y.isDeleted(step.insertions, text.id) || targets.has(text.parentSub as string));
  };

  step.insertions = idSetOf(
    itemsOf(doc, step.insertions, copies).flatMap(({ item, run }) => (isTyped(item) ? [run] : []))
  );
  step.deletions = idSetOf(
    deleted.flatMap(({ item, run, start }) => {
      if (item.parentSub) return leftOut.has(item.parentSub) ? [] : [run];
      if (!(item.parent instanceof Y.Array)) return [run];
      // One item can list several of the lines that are nested in another one.
      const ids = item.content.getContent().slice(start, start + run.length);

      return ids.flatMap((id, index) => (leftOut.has(id) ? [] : [slice(run, index, 1)]));
    })
  );
  return true;
}

/** Applies the collaborators' edits to where a step has put things, as part of its inverse. */
function correct(sharedRoot: YSharedRoot, undoManager: Y.UndoManager, moves: Moves, edits: PeerEdits, from: Side) {
  const { doc } = undoManager;
  // Yjs files a change made while this flag is set under the inverse stack and
  // keeps the rest of the redo history.
  const flag = from === 'after' ? 'undoing' : 'redoing';

  undoManager[flag] = true;
  try {
    doc.transact((transaction) => {
      const { sources, joined } = outsideEditsOf(undoManager);

      joined.push(...applyPeerEdits(sharedRoot, doc, moves, edits, from));
      const adopted = recordedMoves(doc, transaction.changedParentTypes);

      for (const move of adopted) {
        if (sources.has(move.from)) noteCopy(undoManager, move.from, move.to);
        else noteBlock(undoManager, move.to);
      }

      addMoves(doc, moves, adopted, from);
      noteRemoved(undoManager, runsOf(transaction.deleteSet));
    }, undoManager);
  } finally {
    undoManager[flag] = false;
  }
}

/** Runs one undo or redo and keeps the collaborators' edits it would discard. */
export function stepHistoryKeepingPeerEdits(
  sharedRoot: YSharedRoot,
  undoManager: Y.UndoManager,
  direction: 'undo' | 'redo'
) {
  const { doc, undoStack, redoStack } = undoManager;
  const [stack, inverse] = direction === 'undo' ? [undoStack, redoStack] : [redoStack, undoStack];
  const from: Side = direction === 'undo' ? 'after' : 'before';
  const size = inverse.length;

  while (stack.length) {
    const recorded = stack[stack.length - 1];
    const capture = captures.get(recorded);
    const shared = capture?.latest;

    if (shared && shared.direction !== direction) {
      stack.pop();
      continue;
    }

    const step = shared?.item ?? recorded;
    const moves = movesOf(step);
    const observerCount = shared?.seen?.get(undoManager);

    if (moves && observerCount !== undefined) moves.outsideEditsSeen = observerCount;
    stack[stack.length - 1] = step;
    const { count, added, written, sources, joined, removed, lost } = outsideEditsOf(undoManager);
    const seen = moves?.outsideEditsSeen ?? count;
    const edits =
      moves &&
      seen < count &&
      readPeerEdits(sharedRoot, doc, moves, from, {
        isNew: (id) => (added.get(id) ?? -1) >= seen,
        written: () => [...written].flatMap(([text, edit]) => (edit >= seen && restoredText(doc, text)) || []),
        isPart: (id) =>
          originsOf(undoManager, id).some((line) =>
            moves.lines.some(({ before, after }) => line === before || line === after)
          ),
        removed,
        lost: [...lost.values()].flat(),
      });

    const originals = moves?.text.flatMap((both) => follow(doc, both[opposite(from)])) ?? [];

    followRestored(doc, step);
    if (
      (edits && !canReturn(sharedRoot, undoManager, step, moves, edits, from)) ||
      deletesMoved(sharedRoot, undoManager, step, from, moves, edits || undefined)
    ) {
      // The text that has moved is there. What the step has deleted can come back with an earlier one.
      noteRemoved(undoManager, originals);
      moves?.lines.forEach(({ kind, before, after }) => {
        if (from === 'before') {
          // This line stays in its place, where a later redo does not know it.
          if (!sources.has(before)) sources.set(before, '');
        } else if (kind !== 'join') noteCopy(undoManager, before, after);
        else joined.push(...piecesOf(textOf(sharedRoot, after)).map((piece): Joined => [piece, before]));
      });
      if (leaveOutMoves(sharedRoot, undoManager, step, from, moves)) {
        step.meta.set(META_KEY, {
          ...noMoves(),
          isPartial: true,
          outsideEditsSeen: outsideEditsOf(undoManager).count,
        });
      } else {
        stack.pop();
      }

      continue;
    }

    // Yjs gives this text a new id when it can bring it back.
    noteRemoved(undoManager, originals);
    prepareRestored(doc, step);
    // Yjs would go on to the earlier steps, not looked at yet, when this one has nothing left to change.
    const earlier = stack.splice(0, stack.length - 1);
    let popped;

    observers.delete(undoManager);

    try {
      popped = undoManager[direction]();
    } finally {
      stack.splice(0, stack.length, ...earlier);
    }

    if (!popped) continue;
    // Yjs can also take a step without changing anything, which then has no inverse.
    if (!moves || inverse.length === size) return;
    const { meta } = inverse[inverse.length - 1];

    try {
      if (edits) correct(sharedRoot, undoManager, moves, edits, from);
    } finally {
      meta.set(META_KEY, moves);
      // The correction is part of the step. Yjs can also file a step's own changes as more than one.
      joinItems(inverse, size, meta);
      rememberResult(sharedRoot, undoManager, moves, opposite(from));
      const others = observers.get(undoManager);

      if (capture && (shared || others)) {
        // A redo gives a moved line new ids. An editor still holding the
        // original step would otherwise delete it without restoring its text.
        capture.latest = { direction: direction === 'undo' ? 'redo' : 'undo', item: inverse[size], seen: others };
        captures.set(inverse[size], capture);
      }
    }

    return;
  }
}
