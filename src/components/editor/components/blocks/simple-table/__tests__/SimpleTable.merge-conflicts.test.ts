import { type Element, Node } from 'slate';
import * as Y from 'yjs';

import { yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import {
  deleteColumn,
  deleteRow,
  mergeTableCells,
  replaceTableCells,
  unmergeTableCells,
} from '@/application/slate-yjs/utils/simple-table-operations';
import { deleteBlock, executeOperations } from '@/application/slate-yjs/utils/yjs';
import type { SimpleTableNode } from '@/components/editor/editor.type';

import { isSimpleTableCellNode, isSimpleTableRowNode } from '../simple-table.utils';
import { mergedTableCells } from '../SimpleTable.merge';

import { setupSimpleTable } from './setupSimpleTable';

jest.unmock('lodash-es/isEqual');
jest.mock('@/components/editor/parsers/html-parser', () => ({ parseHTML: jest.fn() }));
jest.mock('@/components/editor/parsers/markdown-parser', () => ({ parseMarkdown: jest.fn() }));

const rectangle = ['A1', 'B1', 'A2', 'B2'];

function sharedTable() {
  const state = setupSimpleTable();
  const { editor, ids, replica, sync, table } = state;
  const grid = ids();
  const members = grid.slice(0, 2).map(row => row.slice(0, 2));

  members.flat().forEach((cell, i) => replaceTableCells(editor, [cell], rectangle[i]));
  replaceTableCells(editor, [grid[2][2]], 'C3');
  sync();
  expect(ids(replica)).toEqual(grid);
  expect(Node.string(table(replica))).toBe('A1B1A2B2C3');
  return { ...state, members };
}

// A delete can keep the whole merged value or drop the deleted axis's text.
// Every value outside that axis must still be visible exactly once on reopen.
function expectSurvivors(table: Node, required: string[]) {
  const labels = Node.string(table).match(/[A-C][1-3]/g) ?? [];

  expect(labels.filter(label => label === 'C3' || required.includes(label)).sort()).toEqual(
    [...required, 'C3'].sort()
  );
}

test.each([
  { axis: 'row', index: 0, target: 'anchor', survivors: ['A2', 'B2'] },
  { axis: 'column', index: 0, target: 'anchor', survivors: ['B1', 'B2'] },
  { axis: 'row', index: 1, target: 'covered', survivors: ['A1', 'B1'] },
  { axis: 'column', index: 1, target: 'covered', survivors: ['A1', 'A2'] },
])('legacy client deletes the $target $axis after receiving the merge', ({ axis, index, survivors }) => {
  const { editor, replica, id, members, doc, peer, sync, table } = sharedTable();

  expect(mergeTableCells(editor, id, members)).toBe(true);
  sync();
  expect(mergedTableCells(table(replica)).size).toBe(4);

  // Older clients deleted physical blocks without promoting the anchor.
  // This unstyled table has no row or column attributes to remap.
  const rows = table(replica).children.filter(isSimpleTableRowNode);
  const blocks = axis === 'row' ? [rows[index]] : rows.map(row => row.children.filter(isSimpleTableCellNode)[index]);

  executeOperations(
    replica.sharedRoot,
    blocks.map(block => () => deleteBlock(replica.sharedRoot, block.blockId)),
    'legacyDelete'
  );
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(doc)));
  const reopened = yDocToSlateContent(doc)!.children[0] as SimpleTableNode;
  const widths = reopened.children
    .filter(isSimpleTableRowNode)
    .map(row => row.children.filter(isSimpleTableCellNode).length);

  expect(widths).toEqual(axis === 'row' ? [3, 3] : [2, 2, 2]);
  expect(mergedTableCells(reopened).size).toBe(0);
  expectSurvivors(reopened, survivors);
});

describe.each(['local first', 'peer first'])('offline edits delivered %s', order => {
  // Capture both changes against the same base before either client syncs.
  function captureBase(doc: Y.Doc, peer: Y.Doc) {
    const snapshot = Y.encodeStateAsUpdate(doc);
    const vector = Y.encodeStateVector(doc);

    return () => {
      const changes = [Y.encodeStateAsUpdate(doc, vector), Y.encodeStateAsUpdate(peer, vector)];
      const reopened = new Y.Doc();

      Y.applyUpdate(reopened, snapshot);
      for (const change of order === 'local first' ? changes : changes.reverse()) Y.applyUpdate(reopened, change);
      return yDocToSlateContent(reopened)!.children[0] as SimpleTableNode;
    };
  }

  test('concurrent unmerges restore each original paragraph once', () => {
    const { doc, peer, editor, replica, id, members, table, sync } = sharedTable();
    const original = table();

    expect(mergeTableCells(editor, id, members)).toBe(true);
    sync();
    const reopen = captureBase(doc, peer);

    expect(unmergeTableCells(editor, id, members[0][0])).toBe(true);
    expect(unmergeTableCells(replica, id, members[0][0])).toBe(true);
    expect(reopen()).toEqual(original);
  });

  test.each([
    { axis: 'row', remove: deleteRow },
    { axis: 'column', remove: deleteColumn },
  ])('two peers cannot both relocate the same populated $axis', ({ remove }) => {
    const { doc, peer, editor, replica, id, members, table, sync } = sharedTable();

    expect(mergeTableCells(editor, id, members)).toBe(true);
    sync();
    const reopen = captureBase(doc, peer);
    const before = table();

    remove(editor, id, 1);
    remove(replica, id, 1);
    const result = reopen();

    expectSurvivors(result, rectangle);
    expect(result).toEqual(before);
  });

  test('editing a member offline preserves rich text once, in its original paragraph', () => {
    const { doc, peer, editor, replica, id, members, table } = sharedTable();
    const original = Node.get(table(), [1, 1, 0]) as Element;
    const reopen = captureBase(doc, peer);

    expect(mergeTableCells(editor, id, members)).toBe(true);
    replica.select(replica.end([0, 1, 1]));
    replica.addMark('bold', true);
    replica.insertText(' updated');
    replica.flushLocalChanges();
    const result = reopen();

    expect(Node.string(result)).toBe('A1B1A2B2 updatedC3');
    expect(mergedTableCells(result).get(members[0][0])?.visibleMembers).toEqual(members.flat());
    expect(Node.get(result, [1, 1, 0])).toHaveProperty('blockId', original.blockId);
    expect(Node.leaf(result, [1, 1, 0, 0, 1])).toMatchObject({ bold: true, text: ' updated' });
  });

  test.each([
    { action: 'delete row 1', remove: deleteRow, survivors: ['A2', 'B2'] },
    { action: 'delete column A', remove: deleteColumn, survivors: ['B1', 'B2'] },
    { action: 'merge the same rectangle', remove: null, survivors: rectangle },
  ])('merge A1:B2 while a peer attempts to $action', ({ remove, survivors }) => {
    const { doc, peer, editor, replica, id, members, table } = sharedTable();
    const before = table();
    const reopen = captureBase(doc, peer);

    expect(mergeTableCells(editor, id, members)).toBe(true);
    expect(mergedTableCells(table(replica)).size).toBe(0);
    if (remove) {
      remove(replica, id, 0);
      expect(Node.string(table(replica))).toBe(survivors.join('') + 'C3');
    } else {
      expect(mergeTableCells(replica, id, members)).toBe(true);
    }

    const result = reopen();

    expectSurvivors(result, survivors);
    if (remove) {
      expect(mergedTableCells(result).size).toBe(0);
    } else {
      expect(mergedTableCells(result).get(members[0][0])?.visibleMembers).toEqual(members.flat());
      for (const [i, id] of members.flat().entries()) {
        const path = [Math.floor(i / 2), i % 2];
        const original = Node.ancestor(before, path);

        expect(original).toHaveProperty('blockId', id);
        expect(Node.get(result, path)).toMatchObject({ blockId: id, children: original.children });
        expect(Node.string(Node.get(result, path))).toBe(rectangle[i]);
      }
    }
  });
});
