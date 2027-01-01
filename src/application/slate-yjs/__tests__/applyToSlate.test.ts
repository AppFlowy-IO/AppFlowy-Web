import { describe, expect, it, jest } from '@jest/globals';
import { createEditor, Editor, Element, Transforms } from 'slate';

jest.unmock('lodash-es/isEqual');

import { YjsEditor } from '@/application/slate-yjs';
import {
  getTestingDocData,
  insertBlock,
  withTestingYDoc,
  withTestingYjsEditor,
} from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { withYHistory } from '@/application/slate-yjs/plugins/withHistory';
import { withYjs } from '@/application/slate-yjs/plugins/withYjs';
import { slateContentInsertToYData, yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import { createBlock, getBlock, getChildrenArray } from '@/application/slate-yjs/utils/yjs';
import { BlockType, CollabOrigin, YjsEditorKey } from '@/application/types';

const REMOTE_ORIGIN = 'remote';

function numberedParagraphs(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    type: BlockType.Paragraph,
    data: {},
    children: [{ type: YjsEditorKey.text, children: [{ text: String(i) }] }],
  } as Element));
}

function blankPage() {
  const doc = withTestingYDoc('page-id');

  insertBlock({
    doc,
    blockObject: { id: 'blank', ty: 'paragraph', relation_id: 'blank', text_id: 'blank', data: '{}' },
  }).applyDelta([]);
  const onContentChange = jest.fn();
  const editor = withYHistory(withYjs(createEditor(), doc, {
    localOrigin: CollabOrigin.Local,
    readOnly: false,
    onContentChange,
  }));

  editor.connect();
  onContentChange.mockClear();
  const paste = (nodes: Element[]) => {
    doc.transact(() => slateContentInsertToYData('page-id', 0, nodes, doc), CollabOrigin.LocalManual);
  };

  return { doc, editor, paste, onContentChange };
}

describe('translateYEvents', () => {
  it('loads a large plain paste into a blank page once and preserves undo and redo', async () => {
    const { doc, editor, paste, onContentChange } = blankPage();

    try {
      Transforms.select(editor, Editor.start(editor, [0]));
      await Promise.resolve();
      paste(numberedParagraphs(500));
      expect(onContentChange).toHaveBeenCalledTimes(1);
      expect(editor.children).toEqual(yDocToSlateContent(doc)?.children);
      expect(editor.selection?.focus).toEqual(Editor.start(editor, [500]));
      Transforms.select(editor, Editor.end(editor, [499]));
      await Promise.resolve();

      editor.undo();
      await Promise.resolve();
      expect(editor.children).toHaveLength(1);
      expect(editor.string([])).toBe('');
      expect(editor.selection?.focus).toEqual(Editor.start(editor, [0]));
      editor.redo();
      await Promise.resolve();
      expect(editor.children).toEqual(yDocToSlateContent(doc)?.children);
      expect(editor.string([499])).toBe('499');
      expect(onContentChange).toHaveBeenCalledTimes(3);
    } finally {
      editor.disconnect();
      doc.destroy();
    }
  });

  it('keeps incremental inserts when an active reference follows the original paragraph', () => {
    const { doc, editor, paste, onContentChange } = blankPage();
    const ref = Editor.pointRef(editor, Editor.start(editor, [0]));

    try {
      paste(numberedParagraphs(500));
      expect(onContentChange).not.toHaveBeenCalled();
      expect(ref.current).toEqual(Editor.start(editor, [500]));
      expect(editor.children).toEqual(yDocToSlateContent(doc)?.children);
    } finally {
      ref.unref();
      editor.disconnect();
      doc.destroy();
    }
  });

  it('preserves inline formatting through the incremental path for rich pastes', () => {
    const { doc, editor, paste, onContentChange } = blankPage();
    const nodes = numberedParagraphs(500);

    (nodes[1].children[0] as Element).children = [{ text: 'bold', bold: true }];
    try {
      paste(nodes);
      expect(onContentChange).not.toHaveBeenCalled();
      expect(editor.children).toEqual(yDocToSlateContent(doc)?.children);
      expect(editor.leaf([1, 0, 0])[0]).toMatchObject({ text: 'bold', bold: true });
    } finally {
      editor.disconnect();
      doc.destroy();
    }
  });

  it('reads the sibling list once per transaction when inserting a run of paragraphs', () => {
    const doc = withTestingYDoc('page-id');
    const editor = withTestingYjsEditor(createEditor(), doc);
    const paragraphs = numberedParagraphs(100);

    YjsEditor.connect(editor);
    const page = getBlock('page-id', editor.sharedRoot);
    const siblings = getChildrenArray(page.get(YjsEditorKey.block_children), editor.sharedRoot);
    const reads = jest.spyOn(siblings, 'toArray');

    try {
      doc.transact(() => slateContentInsertToYData('page-id', 0, paragraphs, doc), REMOTE_ORIGIN);
      expect(reads).toHaveBeenCalledTimes(1);
      expect(editor.children).toHaveLength(100);
      expect(editor.string([99])).toBe('99');

      reads.mockClear();
      doc.transact(() => slateContentInsertToYData('page-id', 1, paragraphs.slice(0, 2), doc), REMOTE_ORIGIN);
      expect(reads).toHaveBeenCalledTimes(1);
      expect(editor.children).toEqual(yDocToSlateContent(doc)?.children);
    } finally {
      reads.mockRestore();
      YjsEditor.disconnect(editor);
      doc.destroy();
    }
  });

  it('inserts remote blocks in document order even when their creation order differs', () => {
    const doc = withTestingYDoc('page-id');
    const editor = withTestingYjsEditor(createEditor(), doc);
    const block = (text: string, children: Element[] = [], type = BlockType.Paragraph): Element => ({
      type, data: {}, children: [{ type: YjsEditorKey.text, children: [{ text }] }, ...children],
    } as Element);

    YjsEditor.connect(editor);
    try {
      doc.transact(() => {
        slateContentInsertToYData('page-id', 0, [block('Last sibling')], doc);
        slateContentInsertToYData('page-id', 0, [block('First sibling', [block('Nested child')], BlockType.CalloutBlock)], doc);
      }, REMOTE_ORIGIN);

      expect(editor.children).toEqual(yDocToSlateContent(doc)?.children);
      expect(editor.children).toHaveLength(2);
      expect(editor.string([0])).toBe('First siblingNested child');
      expect(editor.string([1])).toBe('Last sibling');
    } finally {
      YjsEditor.disconnect(editor);
    }
  });

  it('should apply remote block type updates to the matching block id', () => {
    const doc = withTestingYDoc('page-id');
    const insertedId = 'inserted-id';
    const targetId = 'target-id';

    insertBlock({
      doc,
      blockObject: {
        id: insertedId,
        ty: BlockType.Paragraph,
        relation_id: insertedId,
        text_id: insertedId,
        data: '{}',
      },
    }).applyDelta([{ insert: 'Inserted sibling' }]);

    insertBlock({
      doc,
      prevBlockId: insertedId,
      blockObject: {
        id: targetId,
        ty: BlockType.Paragraph,
        relation_id: targetId,
        text_id: targetId,
        data: '{}',
      },
    }).applyDelta([{ insert: 'Target block' }]);

    const editor = withTestingYjsEditor(createEditor(), doc);

    YjsEditor.connect(editor);

    try {
      expect((editor.children as Array<{ blockId: string }>).map((child) => child.blockId)).toEqual([
        insertedId,
        targetId,
      ]);

      const { blocks } = getTestingDocData(doc);
      const targetBlock = blocks.get(targetId);

      if (!targetBlock) {
        throw new Error(`Target block ${targetId} not found`);
      }

      // Remote type updates do not carry a trustworthy Slate path. The Yjs
      // event path gives us the stable block id, so the second block must be
      // updated even though the first block is still at root path [0].
      doc.transact(() => {
        targetBlock.set(YjsEditorKey.block_type, BlockType.HeadingBlock);
        targetBlock.set(YjsEditorKey.block_data, JSON.stringify({ level: 2 }));
      }, REMOTE_ORIGIN);

      expect(editor.children).toHaveLength(2);
      expect(editor.children[0]).toMatchObject({
        blockId: insertedId,
        type: BlockType.Paragraph,
        data: {},
      });
      expect(editor.children[1]).toMatchObject({
        blockId: targetId,
        type: BlockType.HeadingBlock,
        data: { level: 2 },
      });
    } finally {
      YjsEditor.disconnect(editor);
    }
  });

  it('should skip remote block type updates when the block id is not rendered in Slate', () => {
    const doc = withTestingYDoc('page-id');
    const visibleId = 'visible-id';

    insertBlock({
      doc,
      blockObject: {
        id: visibleId,
        ty: BlockType.Paragraph,
        relation_id: visibleId,
        text_id: visibleId,
        data: '{}',
      },
    }).applyDelta([{ insert: 'Visible block' }]);

    const { sharedRoot } = getTestingDocData(doc);
    const orphanBlock = createBlock(sharedRoot, {
      ty: BlockType.Paragraph,
      data: {},
    });
    const editor = withTestingYjsEditor(createEditor(), doc);
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    YjsEditor.connect(editor);

    try {
      // If the stable block id cannot be found in Slate, the remote update
      // should be ignored. Applying it to a fallback path would mutate the
      // visible sibling and recreate the stale-path bug.
      doc.transact(() => {
        orphanBlock.set(YjsEditorKey.block_type, BlockType.HeadingBlock);
        orphanBlock.set(YjsEditorKey.block_data, JSON.stringify({ level: 3 }));
      }, REMOTE_ORIGIN);

      expect(editor.children).toHaveLength(1);
      expect(editor.children[0]).toMatchObject({
        blockId: visibleId,
        type: BlockType.Paragraph,
        data: {},
      });
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Block node not found in Slate editor'), {
        availableBlocks: [visibleId],
      });
    } finally {
      YjsEditor.disconnect(editor);
      errorSpy.mockRestore();
    }
  });
});
