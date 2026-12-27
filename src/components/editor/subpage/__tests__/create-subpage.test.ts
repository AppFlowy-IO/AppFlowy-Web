import { createEditor } from 'slate';
import * as Y from 'yjs';

import { CustomEditor } from '@/application/slate-yjs/command';
import { withYHistory } from '@/application/slate-yjs/plugins/withHistory';
import { withYjs } from '@/application/slate-yjs/plugins/withYjs';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import { initializeDocumentStructure } from '@/application/slate-yjs/utils/yjs';
import {
  BlockType,
  CollabOrigin,
  CreatePageResponse,
  MathEquationBlockData,
  PDFBlockData,
  ViewLayout,
  YDoc,
} from '@/application/types';
import { EditorContextState } from '@/components/editor/EditorContext';

import { createSubpage } from '../create-subpage';

jest.mock('lodash-es/isEqual', () => jest.requireActual('lodash/isEqual'));

function setup() {
  const doc = new Y.Doc() as YDoc;
  initializeDocumentStructure(doc, true);
  const editor = withYHistory(withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local }));
  editor.connect();
  editor.select(editor.start([0]));
  let complete!: (result: CreatePageResponse) => void;
  const request = new Promise<CreatePageResponse>((resolve) => {
    complete = resolve;
  });
  const context: EditorContextState = {
    viewId: 'parent',
    workspaceId: 'workspace',
    readOnly: false,
    addPage: jest.fn(() => request),
    deletePage: jest.fn().mockResolvedValue(undefined),
    openPageModal: jest.fn(),
  };
  return {
    editor,
    context,
    complete,
    dispose: () => {
      editor.disconnect();
      doc.destroy();
    },
  };
}

it('links the full Dashboard page and navigates to its first tab', async () => {
  const f = setup();

  try {
    f.context.navigateToView = jest.fn().mockResolvedValue(undefined);
    const pending = createSubpage(f.editor, f.context, { layout: ViewLayout.Dashboard, name: 'New database' });

    f.complete({ view_id: 'dashboard', view_ids: ['dashboard', 'grid'], container_view_id: 'container' });
    await pending;
    expect(f.context.addPage).toHaveBeenCalledWith('parent', {
      layout: ViewLayout.Dashboard, name: 'New database', is_embedded: false,
    });
    expect(f.editor.children[0]).toMatchObject({ type: BlockType.SubpageBlock, data: { view_id: 'container' } });
    expect(f.context.navigateToView).toHaveBeenCalledWith('dashboard');
    expect(f.context.openPageModal).not.toHaveBeenCalled();
  } finally {
    f.dispose();
  }
});

it('inserts at the original block when the selection changes while creating the child', async () => {
  const f = setup();
  try {
    const firstId = f.editor.children[0].blockId!;
    CustomEditor.addBelowBlock(f.editor, firstId, BlockType.Paragraph, {});
    f.editor.select(f.editor.start([0]));
    const pending = createSubpage(f.editor, f.context);
    f.editor.select(f.editor.start([1]));
    f.complete({ view_id: 'child' });
    await pending;
    expect(f.editor.children[0]).toMatchObject({ type: 'sub_page', data: { view_id: 'child' } });
    expect(f.editor.children[1]).toMatchObject({ type: 'paragraph' });
    expect(f.context.addPage).toHaveBeenCalledWith('parent', { layout: 0 });
    expect(f.context.openPageModal).toHaveBeenCalledWith('child');
  } finally {
    f.dispose();
  }
});

it.each(['deleted', 'disconnected', 'read-only'])(
  'cleans up the child if the insertion point becomes %s',
  async (reason) => {
    const f = setup();
    try {
      const id = f.editor.children[0].blockId!;
      const pending = createSubpage(f.editor, f.context);
      if (reason === 'deleted') CustomEditor.deleteBlock(f.editor, id);
      if (reason === 'disconnected') f.editor.disconnect();
      if (reason === 'read-only') f.editor.readOnly = true;
      f.complete({ view_id: 'child' });
      await pending;
      expect(f.context.deletePage).toHaveBeenCalledWith('child');
      expect(f.context.openPageModal).not.toHaveBeenCalled();
      expect(findSlateEntryByBlockId(f.editor, id)?.[0].type).not.toBe('sub_page');
    } finally {
      f.dispose();
    }
  }
);

it('ignores repeated clicks while creation is pending', async () => {
  const f = setup();
  try {
    const first = createSubpage(f.editor, f.context);
    await createSubpage(f.editor, f.context);
    f.complete({ view_id: 'child' });
    await first;
    expect(f.context.addPage).toHaveBeenCalledTimes(1);
  } finally {
    f.dispose();
  }
});

it('creates the child even when the host does not offer a modal', async () => {
  const f = setup();
  try {
    f.context.openPageModal = undefined;
    const pending = createSubpage(f.editor, f.context);
    f.complete({ view_id: 'child' });
    await pending;
    expect(f.editor.children[0]).toMatchObject({ type: 'sub_page', data: { view_id: 'child' } });
  } finally {
    f.dispose();
  }
});

it('moves the equation into the new page body and uses its formula as the title', async () => {
  const f = setup();
  try {
    const id = f.editor.children[0].blockId!;
    CustomEditor.turnToBlock(f.editor, id, BlockType.EquationBlock, { formula: 'E=mc^2' } as MathEquationBlockData);
    f.editor.select(f.editor.start([0]));
    const pending = createSubpage(f.editor, f.context);
    expect(f.context.addPage).toHaveBeenCalledWith('parent', {
      layout: 0,
      name: 'E=mc^2',
      page_data: {
        type: 'page',
        children: [{ type: BlockType.EquationBlock, data: { formula: 'E=mc^2' }, children: [] }],
      },
    });
    f.complete({ view_id: 'child' });
    await pending;
    expect(f.editor.children[0]).toMatchObject({ type: 'sub_page', data: { view_id: 'child' } });
  } finally {
    f.dispose();
  }
});

it('keeps a formula edited during page creation instead of replacing it with an outdated copy', async () => {
  const f = setup();
  try {
    const id = CustomEditor.turnToBlock(f.editor, f.editor.children[0].blockId!, BlockType.EquationBlock, {
      formula: 'original',
    } as MathEquationBlockData)!;
    f.editor.select(f.editor.start([0]));
    const pending = createSubpage(f.editor, f.context);
    CustomEditor.setBlockData(f.editor, id, { formula: 'newer' });
    f.complete({ view_id: 'child' });
    await pending;
    expect(f.context.deletePage).toHaveBeenCalledWith('child');
    expect(f.editor.children[0]).toMatchObject({ type: BlockType.EquationBlock, data: { formula: 'newer' } });
  } finally {
    f.dispose();
  }
});

it('moves the complete PDF into a child page without losing caption or sizing', async () => {
  const f = setup();
  try {
    const data: PDFBlockData = {
      url: 'https://example.com/report.pdf',
      url_type: 'network' as const,
      name: 'Report.pdf',
      caption: 'Notes',
      widthFactor: 0.5,
      heightFactor: 1.5,
    };
    CustomEditor.turnToBlock(f.editor, f.editor.children[0].blockId!, BlockType.PDFBlock, data);
    f.editor.select(f.editor.start([0]));
    const pending = createSubpage(f.editor, f.context);
    expect(f.context.addPage).toHaveBeenCalledWith('parent', {
      layout: 0,
      name: 'Report.pdf',
      page_data: { type: 'page', children: [{ type: 'pdf', data, children: [] }] },
    });
    f.complete({ view_id: 'child' });
    await pending;
    expect(f.editor.children[0]).toMatchObject({ type: 'sub_page', data: { view_id: 'child' } });
  } finally {
    f.dispose();
  }
});

it('retains a PDF replaced while page creation is in flight', async () => {
  const f = setup();
  try {
    const id = CustomEditor.turnToBlock(f.editor, f.editor.children[0].blockId!, BlockType.PDFBlock, {
      name: 'old.pdf',
    } as import('@/application/types').PDFBlockData)!;
    f.editor.select(f.editor.start([0]));
    const pending = createSubpage(f.editor, f.context);
    CustomEditor.setBlockData(f.editor, id, { name: 'new.pdf' });
    expect(f.editor.children[0]).toMatchObject({ type: 'pdf', data: { name: 'new.pdf' } });
    f.complete({ view_id: 'child' });
    await pending;
    expect(f.context.deletePage).toHaveBeenCalledWith('child');
    expect(f.editor.children[0]).toMatchObject({ type: 'pdf', data: { name: 'new.pdf' } });
  } finally {
    f.dispose();
  }
});
