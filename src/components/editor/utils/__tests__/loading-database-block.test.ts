import { createEditor, Element, Node, Transforms } from 'slate';

import { withYjs } from '@/application/slate-yjs';
import { withTestingYDoc } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { CustomEditor } from '@/application/slate-yjs/command';
import { withYHistory } from '@/application/slate-yjs/plugins/withHistory';
import { slateContentInsertToYData } from '@/application/slate-yjs/utils/convert';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import { dataStringTOJson, getBlock } from '@/application/slate-yjs/utils/yjs';
import { BlockType, CollabOrigin, YjsEditorKey } from '@/application/types';
import {
  createDatabaseNodeData,
  createLoadingDatabaseNodeData,
} from '@/components/editor/components/blocks/database/utils/databaseBlockUtils';

import { CreatedDatabaseBlock, insertDatabaseBlockWithLoading } from '../loading-database-block';

const LOADING = createLoadingDatabaseNodeData('document');
const DASHBOARD = createDatabaseNodeData({ parentId: 'document', viewIds: ['copy'], databaseId: 'database' });
const GONE = 'Database creation target is no longer editable';

function block(type: BlockType, text = ''): Element {
  return { type, data: {}, children: [{ type: YjsEditorKey.text, children: [{ text }] }] } as Element;
}

/** A document of an "Above" paragraph, the block `/` was typed in, and a "Below" paragraph. */
function setup(slashText = '') {
  const doc = withTestingYDoc('document');

  slateContentInsertToYData(
    'document',
    0,
    [block(BlockType.Paragraph, 'Above'), block(BlockType.Paragraph, slashText), block(BlockType.Paragraph, 'Below')],
    doc
  );
  const editor = withYHistory(withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local }));

  editor.connect();
  const slashBlockId = editor.children[1].blockId!;
  let finish!: (created: CreatedDatabaseBlock) => void;
  let fail!: (error: Error) => void;
  const discard = jest.fn().mockResolvedValue(undefined);
  const create = jest.fn(
    () =>
      new Promise<CreatedDatabaseBlock>((resolve, reject) => {
        finish = resolve;
        fail = reject;
      })
  );

  // The cursor is in the block `/` was typed in.
  editor.select(editor.end([1, 0]));
  editor.flushLocalChanges();

  return {
    editor,
    slashBlockId,
    create,
    discard,
    made: () => finish({ data: DASHBOARD, discard }),
    failed: (message: string) => fail(new Error(message)),
    /** What the slash menu does with a database block: in an empty block, or below one with text. */
    insert: () =>
      insertDatabaseBlockWithLoading(editor, {
        targetBlockId: slashBlockId,
        insertLoading: (targetBlockId) => {
          const [target] = findSlateEntryByBlockId(editor, targetBlockId)!;
          const id = CustomEditor.getBlockTextContent(target, 2)
            ? CustomEditor.addBelowBlock(editor, targetBlockId, BlockType.DashboardBlock, LOADING)
            : CustomEditor.turnToBlock(editor, targetBlockId, BlockType.DashboardBlock, LOADING);

          Transforms.deselect(editor);
          return id;
        },
        create,
      }),
    /** The type of each block, with the text of a paragraph. */
    blocks: () =>
      editor.children.map((node) => (node.type === BlockType.Paragraph ? `paragraph:${Node.string(node)}` : node.type)),
    typeIn: (index: number, text: string) => {
      editor.select(editor.end([index, 0]));
      editor.insertText(text);
      editor.flushLocalChanges();
    },
    dispose: () => {
      editor.disconnect();
      doc.destroy();
    },
  };
}

const settle = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};

describe('a database block put in with a loading block', () => {
  it('shows a loading block at once in the place of an empty block, then its database in that block', async () => {
    const f = setup();

    try {
      const pending = f.insert();

      expect(f.blocks()).toEqual(['paragraph:Above', BlockType.DashboardBlock, 'paragraph:Below']);
      expect(f.editor.children[1].data).toEqual(LOADING);
      expect(f.create).toHaveBeenCalledTimes(1);
      const loadingBlockId = f.editor.children[1].blockId;

      f.made();
      await pending;
      expect(f.blocks()).toEqual(['paragraph:Above', BlockType.DashboardBlock, 'paragraph:Below']);
      expect(f.editor.children[1].blockId).toBe(loadingBlockId);
      expect(f.editor.children[1].data).toEqual(DASHBOARD);
      expect(f.discard).not.toHaveBeenCalled();
    } finally {
      f.dispose();
    }
  });

  it('puts the loading block below a block that has text', async () => {
    const f = setup('Notes');

    try {
      const pending = f.insert();

      expect(f.blocks()).toEqual(['paragraph:Above', 'paragraph:Notes', BlockType.DashboardBlock, 'paragraph:Below']);
      expect(f.editor.children[2].data).toEqual(LOADING);
      f.made();
      await pending;
      expect(f.editor.children[1].blockId).toBe(f.slashBlockId);
      expect(f.editor.children[2].data).toEqual(DASHBOARD);
    } finally {
      f.dispose();
    }
  });

  it('saves the loading block as Desktop writes one, and the database without the loading flag', async () => {
    const f = setup();

    try {
      const pending = f.insert();
      const saved = () =>
        dataStringTOJson(getBlock(f.editor.children[1].blockId, f.editor.sharedRoot).get(YjsEditorKey.block_data));

      expect(saved()).toEqual({ parent_id: 'document', is_loading: true });
      f.made();
      await pending;
      expect(saved()).toEqual({
        parent_id: 'document',
        view_ids: ['copy'],
        view_id: 'copy',
        database_id: 'database',
      });
    } finally {
      f.dispose();
    }
  });

  it('is one step of the undo history, which a redo brings back with its database', async () => {
    const f = setup();

    try {
      f.typeIn(0, ' text');
      f.editor.select(f.editor.end([1, 0]));
      const steps = f.editor.undoManager.undoStack.length;
      const pending = f.insert();

      expect(f.editor.undoManager.undoStack).toHaveLength(steps + 1);
      f.made();
      await pending;
      expect(f.editor.undoManager.undoStack).toHaveLength(steps + 1);

      f.editor.undo();
      expect(f.blocks()).toEqual(['paragraph:Above text', 'paragraph:', 'paragraph:Below']);
      expect(f.editor.children[1].blockId).toBe(f.slashBlockId);

      f.editor.redo();
      expect(f.blocks()).toEqual(['paragraph:Above text', BlockType.DashboardBlock, 'paragraph:Below']);
      expect(f.editor.children[1].data).toEqual(DASHBOARD);
    } finally {
      f.dispose();
    }
  });

  it('keeps the steps of edits made while the database is made', async () => {
    const f = setup();

    try {
      const pending = f.insert();

      f.typeIn(2, ' text');
      f.made();
      await pending;
      expect(f.blocks()).toEqual(['paragraph:Above', BlockType.DashboardBlock, 'paragraph:Below text']);
      expect(f.editor.undoManager.undoStack).toHaveLength(2);

      f.editor.undo();
      expect(f.blocks()).toEqual(['paragraph:Above', BlockType.DashboardBlock, 'paragraph:Below']);
      expect(f.editor.children[1].data).toEqual(DASHBOARD);
      f.editor.undo();
      expect(f.blocks()).toEqual(['paragraph:Above', 'paragraph:', 'paragraph:Below']);
    } finally {
      f.dispose();
    }
  });

  it('discards the database of a loading block that was undone, and forgets the redo of that block', async () => {
    const f = setup();

    try {
      const pending = f.insert();

      f.editor.undo();
      expect(f.blocks()).toEqual(['paragraph:Above', 'paragraph:', 'paragraph:Below']);
      f.made();
      await expect(pending).rejects.toThrow(GONE);
      expect(f.discard).toHaveBeenCalledTimes(1);

      // A redo would bring back a loading block that nothing fills in.
      f.editor.redo();
      expect(f.blocks()).toEqual(['paragraph:Above', 'paragraph:', 'paragraph:Below']);
    } finally {
      f.dispose();
    }
  });

  it('keeps the redo of other steps when the loading block was undone', async () => {
    const f = setup();

    try {
      f.typeIn(0, ' text');
      f.editor.select(f.editor.end([1, 0]));
      const pending = f.insert();

      f.editor.undo();
      f.editor.undo();
      expect(f.blocks()).toEqual(['paragraph:Above', 'paragraph:', 'paragraph:Below']);
      f.made();
      await expect(pending).rejects.toThrow(GONE);

      f.editor.redo();
      expect(f.blocks()).toEqual(['paragraph:Above text', 'paragraph:', 'paragraph:Below']);
      f.editor.redo();
      expect(f.blocks()).toEqual(['paragraph:Above text', 'paragraph:', 'paragraph:Below']);
    } finally {
      f.dispose();
    }
  });

  it('shows the database in a loading block that an undo took out and a redo put back', async () => {
    const f = setup();

    try {
      const pending = f.insert();
      const loadingBlockId = f.editor.children[1].blockId;

      f.editor.undo();
      f.editor.redo();
      expect(f.editor.children[1].data).toEqual(LOADING);
      f.made();
      await pending;
      expect(f.editor.children[1].blockId).toBe(loadingBlockId);
      expect(f.editor.children[1].data).toEqual(DASHBOARD);
      expect(f.discard).not.toHaveBeenCalled();

      f.editor.undo();
      expect(f.blocks()).toEqual(['paragraph:Above', 'paragraph:', 'paragraph:Below']);
      f.editor.redo();
      expect(f.editor.children[1].data).toEqual(DASHBOARD);
    } finally {
      f.dispose();
    }
  });

  it('forgets the redo of a loading block that was undone, redone and undone again', async () => {
    const f = setup();

    try {
      const pending = f.insert();

      f.editor.undo();
      f.editor.redo();
      f.editor.undo();
      f.made();
      await expect(pending).rejects.toThrow(GONE);
      expect(f.discard).toHaveBeenCalledTimes(1);

      f.editor.redo();
      expect(f.blocks()).toEqual(['paragraph:Above', 'paragraph:', 'paragraph:Below']);
    } finally {
      f.dispose();
    }
  });

  it('discards the database of a loading block that was deleted', async () => {
    const f = setup();

    try {
      const pending = f.insert();

      CustomEditor.deleteBlock(f.editor, f.editor.children[1].blockId);
      expect(f.blocks()).toEqual(['paragraph:Above', 'paragraph:Below']);
      f.made();
      await expect(pending).rejects.toThrow(GONE);
      expect(f.discard).toHaveBeenCalledTimes(1);
      expect(f.blocks()).toEqual(['paragraph:Above', 'paragraph:Below']);
    } finally {
      f.dispose();
    }
  });
});

describe('a database that cannot be made', () => {
  it('takes the loading block out: the document, its history and the cursor are as they were', async () => {
    const f = setup();

    try {
      f.typeIn(0, ' text');
      f.editor.select(f.editor.end([1, 0]));
      const steps = f.editor.undoManager.undoStack.length;
      const pending = f.insert();

      expect(f.editor.selection).toBeNull();
      f.failed('Copy failed');
      await expect(pending).rejects.toThrow('Copy failed');
      expect(f.discard).not.toHaveBeenCalled();
      expect(f.blocks()).toEqual(['paragraph:Above text', 'paragraph:', 'paragraph:Below']);
      expect(f.editor.selection).toEqual({
        anchor: { path: [1, 0, 0], offset: 0 },
        focus: { path: [1, 0, 0], offset: 0 },
      });
      expect(f.editor.undoManager.undoStack).toHaveLength(steps);
      expect(f.editor.undoManager.redoStack).toHaveLength(0);

      // The step before the loading block is the next one to undo, and nothing puts the block back.
      f.editor.undo();
      expect(f.blocks()).toEqual(['paragraph:Above', 'paragraph:', 'paragraph:Below']);
      f.editor.redo();
      expect(f.blocks()).toEqual(['paragraph:Above text', 'paragraph:', 'paragraph:Below']);
    } finally {
      f.dispose();
    }
  });

  it('saves the document without the loading block', async () => {
    const f = setup();

    try {
      const pending = f.insert();
      const loadingBlockId = f.editor.children[1].blockId!;

      f.failed('Copy failed');
      await expect(pending).rejects.toThrow('Copy failed');
      expect(getBlock(loadingBlockId, f.editor.sharedRoot)).toBeUndefined();
      const paragraph = getBlock(f.editor.children[1].blockId, f.editor.sharedRoot);

      expect(paragraph.get(YjsEditorKey.block_type)).toBe(BlockType.Paragraph);
      expect(paragraph.get(YjsEditorKey.block_parent)).toBe('document');
    } finally {
      f.dispose();
    }
  });

  it('removes only the loading block below a block that has text, and puts the cursor after the text', async () => {
    const f = setup('Notes');

    try {
      const pending = f.insert();

      f.failed('Copy failed');
      await expect(pending).rejects.toThrow('Copy failed');
      expect(f.blocks()).toEqual(['paragraph:Above', 'paragraph:Notes', 'paragraph:Below']);
      expect(f.editor.children[1].blockId).toBe(f.slashBlockId);
      expect(f.editor.selection).toEqual({
        anchor: { path: [1, 0, 0], offset: 5 },
        focus: { path: [1, 0, 0], offset: 5 },
      });
      expect(f.editor.undoManager.undoStack).toHaveLength(0);
    } finally {
      f.dispose();
    }
  });

  it('keeps the steps of edits made meanwhile, and a cursor the user placed', async () => {
    const f = setup();

    try {
      const pending = f.insert();

      f.typeIn(2, ' text');
      const cursor = f.editor.selection;

      f.failed('Copy failed');
      await expect(pending).rejects.toThrow('Copy failed');
      expect(f.blocks()).toEqual(['paragraph:Above', 'paragraph:', 'paragraph:Below text']);
      expect(f.editor.selection).toEqual(cursor);
      expect(f.editor.undoManager.undoStack).toHaveLength(1);

      f.editor.undo();
      expect(f.blocks()).toEqual(['paragraph:Above', 'paragraph:', 'paragraph:Below']);
      // No step is left that would put back the paragraph the loading block took the place of.
      f.editor.undo();
      expect(f.blocks()).toEqual(['paragraph:Above', 'paragraph:', 'paragraph:Below']);
    } finally {
      f.dispose();
    }
  });

  it('leaves no step of a loading block that an undo took out and a redo put back', async () => {
    const f = setup();

    try {
      const pending = f.insert();

      f.editor.undo();
      f.editor.redo();
      f.failed('Copy failed');
      await expect(pending).rejects.toThrow('Copy failed');
      expect(f.blocks()).toEqual(['paragraph:Above', 'paragraph:', 'paragraph:Below']);
      expect(f.editor.undoManager.undoStack).toHaveLength(0);
      f.editor.undo();
      f.editor.redo();
      expect(f.blocks()).toEqual(['paragraph:Above', 'paragraph:', 'paragraph:Below']);
    } finally {
      f.dispose();
    }
  });

  it('forgets the redo of a loading block that was undone', async () => {
    const f = setup();

    try {
      const pending = f.insert();

      f.editor.undo();
      f.failed('Copy failed');
      await expect(pending).rejects.toThrow('Copy failed');
      f.editor.redo();
      expect(f.blocks()).toEqual(['paragraph:Above', 'paragraph:', 'paragraph:Below']);
    } finally {
      f.dispose();
    }
  });
});

describe('an editor that cannot be written to', () => {
  it('makes no database when it is read-only', async () => {
    const f = setup();

    try {
      f.editor.readOnly = true;
      await expect(f.insert()).rejects.toThrow(GONE);
      expect(f.create).not.toHaveBeenCalled();
      expect(f.blocks()).toEqual(['paragraph:Above', 'paragraph:', 'paragraph:Below']);
    } finally {
      f.dispose();
    }
  });

  it.each(['was made', 'could not be made'] as const)(
    'leaves the document alone when it became read-only before the database %s',
    async (outcome) => {
      const f = setup();
      const made = outcome === 'was made';

      try {
        const pending = f.insert();

        f.editor.readOnly = true;
        if (made) f.made();
        else f.failed('Copy failed');
        await expect(pending).rejects.toThrow(made ? GONE : 'Copy failed');
        await settle();
        expect(f.discard).toHaveBeenCalledTimes(made ? 1 : 0);
        expect(f.editor.children[1].data).toEqual(LOADING);
      } finally {
        f.dispose();
      }
    }
  );
});
