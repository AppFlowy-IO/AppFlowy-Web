import { createEditor } from 'slate';
import * as Y from 'yjs';

import { withTestingYDoc } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { withYHistory } from '@/application/slate-yjs/plugins/withHistory';
import { withYjs } from '@/application/slate-yjs/plugins/withYjs';
import {
  alignTableAxis,
  canReorderTable,
  createSimpleTable,
  deleteColumn,
  deleteRow,
  isTableLayoutCurrent,
  reorderColumn,
  reorderRow,
  replaceTableCells,
  resizeTableGrid,
  updateTableData,
} from '@/application/slate-yjs/utils/simple-table-operations';
import { CollabOrigin, TableAlignType, YDoc } from '@/application/types';
import type { SimpleTableNode } from '@/components/editor/editor.type';

import { isSimpleTableCellNode, isSimpleTableRowNode } from '../simple-table.utils';
import { effectiveAlign } from '../SimpleTable.styles';
import { tableCommand } from '../useTableDrag';

jest.unmock('lodash-es/isEqual');

jest.mock('@/components/editor/parsers/html-parser', () => ({ parseHTML: jest.fn() }));
jest.mock('@/components/editor/parsers/markdown-parser', () => ({ parseMarkdown: jest.fn() }));

function setup(isolated = false) {
  const doc = withTestingYDoc('page') as YDoc;

  if (isolated) doc.isIsolatedDraft = true;
  const bind = (document: Y.Doc) =>
    withYHistory(withYjs(createEditor(), document, { readOnly: false, localOrigin: CollabOrigin.Local }));
  const editor = bind(doc);
  const id = createSimpleTable(editor, 'page', 3, 3)!;
  const peer = new Y.Doc();

  Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
  const replica = bind(peer);

  editor.connect();
  replica.connect();
  editor.undoManager.clear();
  const sync = () => Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc, Y.encodeStateVector(peer)));
  const table = (source = editor) => source.children[0] as SimpleTableNode;
  const ids = (source = editor) =>
    table(source)
      .children.filter(isSimpleTableRowNode)
      .map((row) => row.children.filter(isSimpleTableCellNode).map((cell) => cell.blockId));

  return { editor, replica, id, sync, table, ids, doc, peer };
}

test('row and column moves preserve cell references and carry widths and alignment to another editor', () => {
  const { editor, replica, id, sync, table, ids } = setup(true);
  const before = ids();

  updateTableData(editor, id, { column_widths: { 2: 185 } });
  alignTableAxis(editor, id, 'column', 2, TableAlignType.Center);
  alignTableAxis(editor, id, 'row', 0, TableAlignType.Right);
  editor.undoManager.stopCapturing();
  reorderRow(editor, id, 0, 2);
  reorderColumn(editor, id, 2, 0);
  sync();
  const expected = [before[1], before[2], before[0]].map(([a, b, c]) => [c, a, b]);

  expect(ids()).toEqual(expected);
  expect(ids(replica)).toEqual(expected);
  expect(table(replica).data.column_widths).toEqual({ 0: 185 });
  const moved = table(replica).children.filter(isSimpleTableRowNode)[2].children.filter(isSimpleTableCellNode)[0];

  expect(effectiveAlign(table(replica).data, 2, 0, moved.data)).toBe(TableAlignType.Right);
  expect(effectiveAlign(table(replica).data, 1, 0)).toBe(TableAlignType.Center);
  expect(effectiveAlign(table(replica).data, 2, 1)).toBe(TableAlignType.Right);
  editor.undo();
  sync();
  expect(ids(replica)).toEqual(before);
  editor.redo();
  sync();
  expect(ids(replica)).toEqual(expected);
});

test.each(['row', 'column'])('shared editors cannot emit competing %s moves, even while offline', (axis) => {
  const { editor, replica, id, sync, ids, doc, peer } = setup();
  const before = ids();
  const move = axis === 'row' ? reorderRow : reorderColumn;
  const changed = jest.fn();

  doc.on('update', changed);
  peer.on('update', changed);
  move(editor, id, 2, 0);
  move(replica, id, 2, 1);
  sync();
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(doc)));
  expect(changed).not.toHaveBeenCalled();
  expect(ids()).toEqual(before);
  expect(ids(replica)).toEqual(before);
});

test.each(['row', 'column'])('a remote %s move invalidates a pending deletion but allows a new one', (axis) => {
  // Only the sender can move. The other editor must still read updates written by older builds.
  const { editor, replica, id, sync, table, ids } = setup(true);
  const snapshot = table(replica);
  const move = axis === 'row' ? reorderRow : reorderColumn;
  const remove = axis === 'row' ? deleteRow : deleteColumn;
  const command = () => remove(replica, id, 0);

  expect(canReorderTable(replica)).toBe(false);
  move(editor, id, 2, 0);
  sync();
  const moved = ids();

  expect(ids(replica)).toEqual(moved);
  expect(isTableLayoutCurrent(replica, snapshot)).toBe(false);
  tableCommand(replica, command, snapshot);
  expect(ids(replica)).toEqual(moved);
  tableCommand(replica, command, table(replica));
  expect(ids(replica)).toEqual(axis === 'row' ? moved.slice(1) : moved.map((row) => row.slice(1)));
});

test('alignment writes lowercase values and honors legacy markers until an axis changes', () => {
  const { editor, id, table, ids } = setup();
  const snapshot = table();

  alignTableAxis(editor, id, 'column', 0, TableAlignType.Center);
  alignTableAxis(editor, id, 'row', 0, TableAlignType.Right);
  expect(table().data).toMatchObject({ column_aligns: { 0: 'center' }, row_aligns: { 0: 'right' } });
  const cell = () => table().children.filter(isSimpleTableRowNode)[0].children.filter(isSimpleTableCellNode)[0];

  expect(cell().data).toMatchObject({ row_align_override: 'right/center' });
  updateTableData(editor, ids()[0][0], { row_align_override: 'Right/Center' });
  expect(effectiveAlign(table().data, 0, 0, cell().data)).toBe(TableAlignType.Right);
  updateTableData(editor, id, { column_aligns: { 0: 'Left' } });
  expect(effectiveAlign(table().data, 0, 0, cell().data)).toBe(TableAlignType.Left);
  expect(isTableLayoutCurrent(editor, snapshot)).toBe(true);
});

test('a legacy Flutter default yields to the row until a column alignment is explicitly chosen', () => {
  const { editor, id, table } = setup();
  const cell = () => table().children.filter(isSimpleTableRowNode)[0].children.filter(isSimpleTableCellNode)[0];
  const current = () => effectiveAlign(table().data, 0, 0, cell().data);

  updateTableData(editor, id, { column_aligns: { 0: 'left' }, row_aligns: { 0: 'right' } });
  expect(current()).toBe(TableAlignType.Right);
  expect(cell().data).not.toHaveProperty('column_align_override');
  alignTableAxis(editor, id, 'column', 0, TableAlignType.Left);
  expect(cell().data).toMatchObject({ column_align_override: 'right/left' });
  expect(current()).toBe(TableAlignType.Left);
  updateTableData(editor, id, { row_aligns: { 0: 'center' } });
  expect(current()).toBe(TableAlignType.Center);
  alignTableAxis(editor, id, 'row', 0, TableAlignType.Right);
  expect(cell().data).not.toHaveProperty('column_align_override');
  expect(current()).toBe(TableAlignType.Right);
});

test('shrinking rechecks the persisted edge, including whitespace, before deleting anything', () => {
  const { editor, id, ids } = setup();
  const before = ids();

  replaceTableCells(editor, [before[2][2]], ' ');
  resizeTableGrid(editor, id, 1, 1);
  expect(ids()).toEqual(before);
  replaceTableCells(editor, [before[2][2]], '');
  resizeTableGrid(editor, id, 1, 1);
  expect(ids()).toEqual([[before[0][0]]]);
  resizeTableGrid(editor, id, 0, 0);
  expect(ids()).toEqual([[before[0][0]]]);
});
