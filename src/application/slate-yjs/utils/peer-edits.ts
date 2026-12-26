import { AttributeMap } from 'quill-delta';
import * as Y from 'yjs';

import { CONTAINER_BLOCK_TYPES } from '@/application/slate-yjs/command/const';
import { BlockType, YjsEditorKey, YSharedRoot } from '@/application/types';

import {
  follow,
  latestCopyOf,
  lengthOf,
  MarkedRun,
  MoveKind,
  pair,
  Piece,
  piecesOf,
  Run,
  RunMap,
  setOfRuns,
  slice,
  stringOf,
} from './moved-text';
import {
  deleteBlock,
  ensureBlockHasChildren,
  getBlock,
  getBlockIndex,
  getChildrenArray,
  getPageId,
  getText,
  moveNode,
  updateBlockParent,
} from './yjs';

export type Side = 'before' | 'after';
export type Line = Record<Side, string> & {
  kind: MoveKind;
  inFront: string;
  /** One side was missing at an undo or redo of the step, because others had removed it. The step cannot bring it back. */
  isBroken?: boolean;
};

/** Text that has come into a line from another one, with the id of that. */
export type Joined = [Run, string];

/** What a history step has moved. */
export type Moves = {
  /** The same characters before and after the step. */
  text: Record<Side, MarkedRun>[];
  lines: Line[];
  /** The characters in these lines when the step was last made, undone or redone. */
  knownText: Run[];
  /** The blocks these lines were in by then. */
  parents: Set<string>;
  /** How many changes others had made by then. */
  outsideEditsSeen: number;
  /** The step could not move things back, so it only gives back what it has deleted and takes away what it has typed. */
  isPartial?: boolean;
};

/** What others have made of the moved lines, read before Yjs takes the step back. */
export type PeerEdits = {
  /** The text of each line. `copy` is where a character is on the other side of the step. */
  texts: Map<string, (Piece & { known: boolean; copy?: MarkedRun })[]>;
  /** `added` are the new lines right behind the line, `above` those in front of the first line that is not new. */
  lines: Map<string, { type: BlockType; children: string[]; added: string[]; above: string[] }>;
  isNew: (id: string) => boolean;
  /** Whether a new line was the end of a moved one, or was nested in it. */
  isPart: (id: string) => boolean;
  /** The texts they have changed since the step. */
  written: () => Y.Text[];
  /** Text on the other side of the step that is not to come back, as others have removed it on this one. */
  removed: Run[];
  /** The same for what has gone with a whole line. */
  lost: Run[];
};

/** One undo or redo, once Yjs has made it. */
type Step = {
  sharedRoot: YSharedRoot;
  doc: Y.Doc;
  moves: Moves;
  edits: PeerEdits;
  from: Side;
  to: Side;
  /** Where each line came from or went to. When it was split or joined too, the copy of the whole line counts. */
  counterparts: Map<string, Line>;
  isMoved: RunMap<true>;
};

export const opposite = (side: Side): Side => (side === 'before' ? 'after' : 'before');
/** Whether a step that starts from this side puts the line's text into the other line, and so removes the line. */
export const joins = ({ kind }: Line, from: Side) => kind !== 'copy' && (kind === 'join') === (from === 'before');
/** What is on one side of a step, and its counterpart on the other. */
export const sides = <T>(side: Side, here: T, there: T) =>
  ({ [side]: here, [opposite(side)]: there } as Record<Side, T>);
export const marked = ({ client, clock, length, marks }: MarkedRun): MarkedRun => ({ client, clock, length, marks });
export const live = (doc: Y.Doc, run: Run) => follow(doc, run).filter(({ deleted }) => !deleted);

export const textAt = (doc: Y.Doc, { client, clock }: Run) =>
  Y.getItem(doc.store, Y.createID(client, clock)).parent as unknown as Y.Text;

export function textOf(sharedRoot: YSharedRoot, id: string) {
  const block = getBlock(id, sharedRoot);

  return block && getText(block.get(YjsEditorKey.block_external_id), sharedRoot);
}

function childrenOf(sharedRoot: YSharedRoot, id: string) {
  const block = getBlock(id, sharedRoot);

  return (block && getChildrenArray(block.get(YjsEditorKey.block_children), sharedRoot)?.toArray()) ?? [];
}

/** What a line is nested in, from the inside out. */
export function parentsOf(sharedRoot: YSharedRoot, id: string) {
  const parentOf = (line: string): string | undefined => getBlock(line, sharedRoot)?.get(YjsEditorKey.block_parent);
  const parents = new Set<string>();

  // Two others can have nested two lines in each other at the same moment.
  for (let parent = parentOf(id); parent && !parents.has(parent); parent = parentOf(parent)) parents.add(parent);
  return [...parents];
}

/** The step's lines that are in the document now, on whichever side. */
export function presentLines(sharedRoot: YSharedRoot, { lines }: Moves) {
  return [...new Set(lines.flatMap(({ before, after }) => [before, after]))].filter((id) => getBlock(id, sharedRoot));
}

/** Fewer characters could be in any text by chance. */
export const MIN_LENGTH = 4;

/** Whether others have a line now as it was before the step has split it or after it has joined it, with this at its end. */
export function haveWhole({ written }: PeerEdits, { inFront }: Line, pieces: Piece[]) {
  const end = inFront.slice(-8) + stringOf(pieces);

  return end.length >= MIN_LENGTH && written().some((text) => text.toString().includes(end));
}

export function readPeerEdits(
  sharedRoot: YSharedRoot,
  doc: Y.Doc,
  moves: Moves,
  from: Side,
  { removed, lost, ...rest }: Pick<PeerEdits, 'isNew' | 'isPart' | 'written' | 'removed' | 'lost'>
): PeerEdits {
  const to = opposite(from);
  const edits: PeerEdits = { ...rest, texts: new Map(), lines: new Map(), removed: [], lost: [] };
  const [isRemoved, isLost] = [setOfRuns(removed), setOfRuns(lost)];
  const known = setOfRuns(moves.knownText.flatMap((run) => live(doc, run)));
  const copies = new RunMap(
    moves.text.flatMap((both) =>
      follow(doc, both[from]).flatMap((run): [Run, Record<Side, MarkedRun>][] => {
        const copy = slice(both[to], run.offset, run.length);

        if (!run.deleted) return [[run, { ...both, [to]: copy }]];
        for (const { start, length, value } of isRemoved.cut(run)) {
          if (!value) continue;
          for (const part of isLost.cut(slice(run, start, length))) {
            edits[part.value ? 'lost' : 'removed'].push(slice(copy, start + part.start, part.length));
          }
        }

        return [];
      })
    )
  );
  const ids = presentLines(sharedRoot, moves);
  // Two others can have moved a line to two places at the same moment. It stays where it is then.
  const nestedIn = (parent: string) =>
    childrenOf(sharedRoot, parent).filter((id) => getBlock(id, sharedRoot)?.get(YjsEditorKey.block_parent) === parent);
  const added = new Map<string, string[]>();
  const above = new Map<string, string[]>();

  for (const parent of new Set(ids.map((id) => getBlock(id, sharedRoot).get(YjsEditorKey.block_parent)))) {
    const first: string[] = [];
    let behind = first;

    for (const id of nestedIn(parent)) {
      if (edits.isNew(id)) {
        behind.push(id);
        continue;
      }

      if (behind === first) above.set(id, first);
      added.set(id, (behind = []));
    }
  }

  for (const id of ids) {
    const pieces = piecesOf(textOf(sharedRoot, id)).flatMap((piece) =>
      copies.cut(piece).flatMap(({ start, length, value, offset }) => {
        const part = slice(piece, start, length);

        if (value) {
          const copy = slice(value[to], offset, length);
          const edit = AttributeMap.diff(value[from].marks, piece.marks);

          return [{ ...part, known: true, copy: { ...copy, marks: AttributeMap.compose(copy.marks, edit) ?? {} } }];
        }

        return known.cut(part).map((cut) => ({ ...slice(part, cut.start, cut.length), known: Boolean(cut.value) }));
      })
    );

    edits.texts.set(id, pieces);
    edits.lines.set(id, {
      type: getBlock(id, sharedRoot).get(YjsEditorKey.block_type),
      children: childrenOf(sharedRoot, id),
      added: added.get(id) ?? [],
      above: above.get(id) ?? [],
    });
  }

  return edits;
}

function indexOf(text: Y.Text, { client, clock }: Run) {
  let index = 0;

  for (let item = text._start; item; item = item.right) {
    const offset = clock - item.id.clock;

    if (item.id.client === client && offset >= 0 && offset < item.length) return index + offset;
    if (!item.deleted && item.countable) index += item.length;
  }

  return index;
}

function insertAt(text: Y.Text, index: number, pieces: Piece[]) {
  text.applyDelta([
    { retain: index },
    // Yjs changes the attributes it is given.
    ...pieces.map(({ insert, marks }) => ({ insert, attributes: { ...marks } })),
  ]);
  return piecesOf(text, index, index + lengthOf(pieces));
}

/** Calls back for the parts of a text that a map has a value for, the last one first. */
function eachPart<T>(
  text: Y.Text,
  values: RunMap<T>,
  callback: (index: number, length: number, value: T, piece: Piece) => void
) {
  let index = text.length;

  for (const piece of piecesOf(text).reverse()) {
    index -= piece.length;
    for (const { start, length, value } of values.cut(piece).reverse()) {
      if (value !== undefined) callback(index + start, length, value, piece);
    }
  }
}

/** Runs the callback once for each text that some of the characters are in. */
function byText<T>(doc: Y.Doc, runs: [Run, T][], callback: (text: Y.Text, values: RunMap<T>) => void) {
  const now = runs.flatMap(([run, value]) => live(doc, run).map((part): [Run, T] => [part, value]));
  const values = new RunMap(now);

  new Set(now.map(([run]) => textAt(doc, run))).forEach((text) => callback(text, values));
}

/**
 * Moves what others typed in a line behind the character in front of it. `ends`: the text that has the
 * last character of each line now. `joined`: what has come into a line that is parted again, or joined
 * to this one, with the id of the line they typed it in.
 */
function moveTypedText({ sharedRoot, doc, moves, edits, from, to, counterparts, isMoved }: Step, moved: Run[]) {
  const ends = new Map<string, Y.Text>();
  const joined: Joined[] = [];

  edits.texts.forEach((pieces, id) => {
    const otherLines = moves.lines
      .filter((line) => line.kind === 'join' && line[from] === id)
      .map((line) => textOf(sharedRoot, line[to]));

    const move = (piece: Piece, target: Y.Text, index: number) => {
      const inserted = insertAt(target, index, [piece]);

      pair([piece], inserted).forEach(([source, copy]) => moves.text.push(sides(from, marked(source), marked(copy))));
      moved.push(piece);
      if (otherLines.includes(target)) joined.push(...inserted.map((run): Joined => [run, id]));
      return inserted[inserted.length - 1];
    };

    const text = textOf(sharedRoot, id);
    /** Typed at the start of the line, so it goes in front of the next character. */
    const waiting: Piece[] = [];
    let last: Run | undefined;

    for (const piece of pieces) {
      if (!piece.known) {
        if (!last) waiting.push(piece);
        else if (textAt(doc, last) === text) last = piece;
        else last = move(piece, textAt(doc, last), indexOf(textAt(doc, last), last) + last.length);
        continue;
      }

      const now = live(doc, piece.copy ?? piece);

      if (!now.length) continue;
      const target = textAt(doc, now[0]);

      if (target !== text) waiting.forEach((typed) => move(typed, target, indexOf(target, now[0])));
      waiting.length = 0;
      last = now[now.length - 1];
    }

    // A line in which nothing older is left keeps what follows it, if it stays.
    if (last || text) ends.set(id, last ? textAt(doc, last) : text);
    const line = counterparts.get(id);
    const target = line && textOf(sharedRoot, line[to]);

    if (text || !target) return;
    // The line is gone, and so is every character it had: only the lines still tell where this goes.
    let index = line.kind === 'above' ? 0 : target.length;

    if (line.kind !== 'above' && edits.texts.has(line[to])) eachPart(target, isMoved, (start) => (index = start));

    for (const typed of waiting) {
      move(typed, target, index);
      index += typed.length;
    }
  });

  return { ends, joined };
}

/**
 * The texts of lines that a step has parted again from one that others have removed. They may have
 * done that before they could see this in it, so it comes back unless they have it somewhere else.
 */
function partedAgain({ sharedRoot, doc, moves, edits, to }: Step) {
  const isLost = setOfRuns(edits.lost.flatMap((run) => live(doc, run)));
  const parted = moves.lines.filter((line) => {
    if (!joins(line, to)) return false;
    const pieces = piecesOf(textOf(sharedRoot, line[to])).flatMap((piece) =>
      isLost.cut(piece).flatMap(({ start, length, value }) => (value ? [slice(piece, start, length)] : []))
    );

    return !haveWhole(edits, line, pieces);
  });

  return new Set(parted.map((line) => textOf(sharedRoot, line[to])));
}

function deleteText(doc: Y.Doc, runs: Run[]) {
  byText(
    doc,
    runs.map((run): [Run, true] => [run, true]),
    (text, values) => eachPart(text, values, (index, length) => text.delete(index, length))
  );
}

/** Gives moved text the formatting it had on this side of the step, with what others have changed in it. */
function restoreMarks(doc: Y.Doc, copies: MarkedRun[]) {
  byText(
    doc,
    copies.map((copy): [Run, MarkedRun['marks']] => [copy, copy.marks]),
    (text, values) =>
      eachPart(text, values, (index, length, marks, piece) => {
        const edit = AttributeMap.diff(piece.marks, marks);

        if (edit) text.format(index, length, edit);
      })
  );
}

/**
 * Puts the lines others have nested in the moved ones, or split off them, where these are now, and
 * leaves out those they have removed. Every other line they have added stays in its place: they can
 * be writing in it, and moving it would take that away from them.
 */
function moveLines(
  { sharedRoot, doc, moves, edits, from, to, counterparts }: Step,
  ends: Map<string, Y.Text>,
  emptied: Set<Y.Text>
) {
  const parentOf = (id: string) => getBlock(id, sharedRoot)?.get(YjsEditorKey.block_parent);
  const behind = (id: string) => ({ parent: parentOf(id), index: getBlockIndex(id, sharedRoot) + 1 });

  /** The next line that is not nested in this one. */
  const nextOf = (id: string): string | undefined => {
    const { parent, index } = behind(id);

    return childrenOf(sharedRoot, parent)[index] ?? (getBlock(parentOf(parent), sharedRoot) && nextOf(parent));
  };

  /** Moves a line others have added. Editors only show a block in a new place when it is a new block. */
  const adopt = (id: string, place: ReturnType<typeof behind>) => {
    const block = getBlock(id, sharedRoot);
    const parent = getBlock(place.parent, sharedRoot);
    const present = getBlock(parentOf(id), sharedRoot);

    // Old documents have lines without a list for the nested ones.
    ensureBlockHasChildren(sharedRoot, parent);
    if (present) ensureBlockHasChildren(sharedRoot, present);
    else updateBlockParent(sharedRoot, block, parent, place.index);

    return moveNode(sharedRoot, block, parent, place.index) ?? id;
  };

  // Others have removed these lines, and with them all of their text. A blank line may only have lost the one next to it.
  const removed = moves.lines
    .filter((line) => !edits.lines.has(line[from]) && !edits.lines.has(line[to]))
    .filter((line) => line.kind === 'copy' || emptied.has(textOf(sharedRoot, line[to])))
    .map((line) => line[to])
    .reverse();
  const isEmpty = (id: string) => !textOf(sharedRoot, id)?.length && !childrenOf(sharedRoot, id).length;
  /** Without its last line a column goes away, and with the second last column the layout, which copies the other lines. */
  const isLastInColumn = (id: string) =>
    getBlock(parentOf(id), sharedRoot)?.get(YjsEditorKey.block_type) === BlockType.ColumnBlock &&
    childrenOf(sharedRoot, parentOf(id)).every((child) => child === id);

  /** What others have nested in a line that is still there, or put behind it, can have to go along to this one. */
  const isOwner = (id: string) => moves.lines.some((line) => line[to] === id && edits.lines.has(line[from]));

  // As long as they are there, what others have added seems to be out of its place.
  for (const id of removed) {
    if (getBlock(id, sharedRoot) && isEmpty(id) && !isLastInColumn(id) && !isOwner(id)) deleteBlock(sharedRoot, id);
  }

  const owners = new Map(presentLines(sharedRoot, moves).map((id) => [textOf(sharedRoot, id), id]));

  edits.lines.forEach(({ type, children, added, above }, id) => {
    const end = ends.get(id);
    // What is nested in a line or behind it comes after its last character.
    const owner = (end && owners.get(end)) ?? counterparts.get(id)?.[to] ?? id;

    // The line itself may be gone, or what it is nested in.
    if (!parentsOf(sharedRoot, owner).includes(getPageId(sharedRoot))) return;
    const ownerType = getBlock(owner, sharedRoot).get(YjsEditorKey.block_type);
    const isContainer = ownerType === type || CONTAINER_BLOCK_TYPES.includes(ownerType);
    let place = isContainer ? { parent: owner, index: 0 } : behind(owner);
    const known = children.filter((child) => !edits.isNew(child));
    const firstStayed = known.length && getBlock(known[0], sharedRoot);

    // What others have added above or behind nested lines that have stayed is still in its place.
    for (const child of firstStayed ? children.slice(children.indexOf(known[0])) : children) {
      const copy = counterparts.get(child)?.[to];

      if (getBlock(child, sharedRoot)) {
        // Others have moved the owner into this very line.
        if ([place.parent, ...parentsOf(sharedRoot, place.parent)].includes(child)) continue;
        const isInPlace = !edits.isNew(child) || childrenOf(sharedRoot, place.parent)[place.index] === child;

        // The line it was in may be gone.
        place = behind(isInPlace && getBlock(parentOf(child), sharedRoot) ? child : adopt(child, place));
      } else if (copy && copy !== owner && getBlock(copy, sharedRoot)) {
        place = behind(copy);
      }
    }

    // The column they were in may be gone.
    for (const line of above) {
      if (getBlock(line, sharedRoot) && !getBlock(parentOf(line), sharedRoot)) {
        adopt(line, { parent: parentOf(owner), index: getBlockIndex(owner, sharedRoot) });
      }
    }

    let last = owner;
    let goAlong = false;

    for (const line of added) {
      if (!getBlock(line, sharedRoot)) continue;
      goAlong ||= edits.isPart(line);
      if (nextOf(last) === line || parentOf(line) === owner) last = line;
      else if (goAlong || !getBlock(parentOf(line), sharedRoot)) last = adopt(line, behind(last));
    }
  });

  for (const line of removed) {
    const id = latestCopyOf(doc, line);

    if (getBlock(id, sharedRoot) && isEmpty(id)) deleteBlock(sharedRoot, id);
  }
}

/** Applies what others have changed to where the step has put things. Returns what that has brought into another line. */
export function applyPeerEdits(sharedRoot: YSharedRoot, doc: Y.Doc, moves: Moves, edits: PeerEdits, from: Side) {
  const to = opposite(from);
  const pieces = [...edits.texts.values()].flat();
  const copies = pieces.flatMap(({ copy }) => (copy ? [copy] : []));
  const counterparts = new Map<string, Line>();

  const isPresent = (line: Line) => Boolean(getBlock(line[to], sharedRoot));

  for (const line of moves.lines) {
    const other = counterparts.get(line[from]);
    // Others can have removed one of several lines that this step gives back.
    const isBetter = other && isPresent(line) !== isPresent(other) ? isPresent(line) : other?.kind !== 'copy';

    if (isBetter) counterparts.set(line[from], line);
  }

  moves.text = pieces.flatMap((piece) => (piece.copy ? [sides(from, marked(piece), piece.copy)] : []));
  const isMoved = setOfRuns(copies.flatMap((run) => live(doc, run)));
  const step: Step = { sharedRoot, doc, moves, edits, from, to, counterparts, isMoved };
  const parted = partedAgain(step);
  const removed = [
    ...edits.removed.flatMap((run) => live(doc, run)),
    ...edits.lost.flatMap((run) => live(doc, run)).filter((run) => !parted.has(textAt(doc, run))),
  ];
  const { ends, joined } = moveTypedText(step, removed);
  const emptied = new Set(removed.map((run) => textAt(doc, run)));

  deleteText(doc, removed);
  restoreMarks(doc, copies);
  moveLines(step, ends, emptied);
  moves.lines.forEach((line) => (line.isBroken ||= !edits.lines.has(line[from])));
  return joined;
}
