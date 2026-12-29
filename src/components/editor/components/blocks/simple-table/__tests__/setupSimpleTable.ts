import { createEditor } from 'slate';
import * as Y from 'yjs';

import { withTestingYDoc } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { withYHistory } from '@/application/slate-yjs/plugins/withHistory';
import { withYjs } from '@/application/slate-yjs/plugins/withYjs';
import { createSimpleTable } from '@/application/slate-yjs/utils/simple-table-operations';
import { CollabOrigin, YDoc } from '@/application/types';
import type { SimpleTableNode } from '@/components/editor/editor.type';

import { isSimpleTableCellNode, isSimpleTableRowNode } from '../simple-table.utils';

/** Changes less than 200 ms apart are one undo step. Tests must not depend on how fast the machine is. */
function joinUndoSteps(undoManager: Y.UndoManager) {
  let lastChange = 0;

  Object.defineProperty(undoManager, 'lastChange', {
    // `stopCapturing` sets it to 0, which still ends the step.
    get: () => (lastChange === 0 ? 0 : Date.now()),
    set: (value: number) => {
      lastChange = value;
    },
  });
}

export function setupSimpleTable(isolated = false, seed?: (doc: YDoc, tableId: string) => void) {
  const doc = withTestingYDoc('page') as YDoc;

  if (isolated) doc.isIsolatedDraft = true;
  const bind = (document: Y.Doc) => {
    const bound = withYHistory(
      withYjs(createEditor(), document, { readOnly: false, localOrigin: CollabOrigin.Local })
    );

    joinUndoSteps(bound.undoManager);
    return bound;
  };

  const editor = bind(doc);
  const id = createSimpleTable(editor, 'page', 3, 3)!;

  seed?.(doc, id);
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
