import { createEditor } from 'slate';
import * as Y from 'yjs';

import { withTestingYDoc } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { withYHistory } from '@/application/slate-yjs/plugins/withHistory';
import { withYjs } from '@/application/slate-yjs/plugins/withYjs';
import {
  alignTableAxis,
  createSimpleTable,
  reorderColumn,
  reorderRow,
  replaceTableCells,
  resizeTableGrid,
  updateTableData,
} from '@/application/slate-yjs/utils/simple-table-operations';
import { CollabOrigin, TableAlignType } from '@/application/types';
import type { SimpleTableNode } from '@/components/editor/editor.type';

import { isSimpleTableCellNode, isSimpleTableRowNode } from '../simple-table.utils';
import { effectiveAlign } from '../SimpleTable.styles';

jest.unmock('lodash-es/isEqual');

jest.mock('@/components/editor/parsers/html-parser', () => ({ parseHTML: jest.fn() }));
jest.mock('@/components/editor/parsers/markdown-parser', () => ({ parseMarkdown: jest.fn() }));

function setup() {
  const doc = withTestingYDoc('page');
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

  return { editor, replica, id, sync, table, ids };
}

test('row and column moves preserve cell references and carry widths and alignment to another editor', () => {
  const { editor, replica, id, sync, table, ids } = setup();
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
