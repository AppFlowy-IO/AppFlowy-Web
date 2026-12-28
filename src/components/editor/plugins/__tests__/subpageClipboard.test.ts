import { createEditor, Element, Node } from 'slate';
import { withReact } from 'slate-react';

import type { FirstBodyOwner } from '@/application/row-document/first-body-owner';
import { withYjs } from '@/application/slate-yjs';
import { withTestingYDoc } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { CustomEditor } from '@/application/slate-yjs/command';
import { withYHistory } from '@/application/slate-yjs/plugins/withHistory';
import { slateContentInsertToYData, yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import { BlockType, CollabOrigin, View, ViewLayout, YjsEditorKey } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import {
  assertGenericDeepDuplicateIsSafe,
  FORM_DEEP_DUPLICATE_CHECK_FAILED_MESSAGE,
  FORM_DEEP_DUPLICATE_UNAVAILABLE_MESSAGE,
} from '@/components/app/view-actions/formDuplicateSafety';
import { setupSimpleTable } from '@/components/editor/components/blocks/simple-table/__tests__/setupSimpleTable';
import { EditorContextState } from '@/components/editor/EditorContext';

import { withInsertData } from '../withInsertData';
import { withSubpages } from '../withSubpages';

jest.mock('@/components/_shared/notify', () => ({ notify: { error: jest.fn() } }));

const settle = async () => {
  for (let i = 0; i < 60; i++) await Promise.resolve();
};

function block(type: BlockType, text = '', data = {}): Element {
  return { type, data, children: [{ type: YjsEditorKey.text, children: [{ text }] }] } as Element;
}

function clipboardData(nodes: Element[], text = ''): DataTransfer {
  const values: Record<string, string> = {
    'application/x-appflowy-fragment': window.btoa(encodeURIComponent(JSON.stringify(nodes))),
    'text/plain': text,
  };

  return { files: [], getData: (type: string) => values[type] ?? '' } as unknown as DataTransfer;
}

function setup() {
  const doc = withTestingYDoc('parent');
  slateContentInsertToYData('parent', 0, [block(BlockType.Paragraph, 'AB')], doc);
  const context: EditorContextState = {
    workspaceId: 'workspace',
    viewId: 'parent',
    readOnly: false,
    duplicatePage: jest.fn(async (id, options) => {
      options?.onDuplicated?.(`${id}-copy`);
    }),
    restorePage: jest.fn().mockResolvedValue(undefined),
    loadTrashViews: jest.fn().mockResolvedValue([{ view_id: 'child', parent_view_id: 'source' }]),
    movePage: jest.fn().mockResolvedValue(undefined),
    deletePage: jest.fn().mockResolvedValue(undefined),
  };
  const editor = withSubpages(
    withInsertData(
      withReact(withYHistory(withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local })))
    ),
    () => context
  ) as ReturnType<typeof withYHistory>;
  editor.connect();
  editor.select({ path: [0, 0, 0], offset: 1 });
  return {
    editor,
    context,
    dispose: () => {
      editor.disconnect();
      doc.destroy();
    },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
});

it.each([false, true])('refuses first-body subpage paste before copy/move side effects (cut=%s)', async (wasCut) => {
  const f = setup();
  const before = JSON.stringify(f.editor.children);

  // The host provides this owner only for its detached, unpublished row draft.
  f.editor.firstBody = {} as FirstBodyOwner;
  try {
    f.editor.insertData(clipboardData([block(BlockType.SubpageBlock, '', { view_id: 'child', was_cut: wasCut })]));
    await settle();
    expect(f.context.duplicatePage).not.toHaveBeenCalled();
    expect(f.context.restorePage).not.toHaveBeenCalled();
    expect(f.context.movePage).not.toHaveBeenCalled();
    expect(f.context.deletePage).not.toHaveBeenCalled();
    expect(f.context.loadTrashViews).not.toHaveBeenCalled();
    expect(JSON.stringify(f.editor.children)).toBe(before);
    expect(notify.error).toHaveBeenCalledTimes(1);
  } finally {
    f.dispose();
  }
});

it.each([BlockType.GridBlock, BlockType.FeedBlock, BlockType.DatabaseGalleryBlock])(
  'refuses an owned %s clipboard fragment before changing a first-body draft',
  async (type) => {
    const f = setup();
    const before = JSON.stringify(f.editor.children);
    const beforeYjs = JSON.stringify(f.editor.sharedRoot.toJSON());

    f.editor.firstBody = { allowSlateMutation: () => true } as FirstBodyOwner;
    try {
      f.editor.insertData(clipboardData([block(type, '', { view_id: 'owned' })]));
      await settle();
      expect(JSON.stringify(f.editor.children)).toBe(before);
      expect(JSON.stringify(f.editor.sharedRoot.toJSON())).toBe(beforeYjs);
      expect(f.context.duplicatePage).not.toHaveBeenCalled();
      expect(notify.error).toHaveBeenCalledTimes(1);
    } finally {
      f.dispose();
    }
  }
);

it.each([BlockType.Paragraph, BlockType.HeadingBlock])(
  'merges leading %s text at the caret before a subpage',
  async (type) => {
    const f = setup();
    try {
      f.editor.insertData(clipboardData([block(type, 'X'), block(BlockType.SubpageBlock, '', { view_id: 'child' })]));
      await settle();
      expect(f.editor.children.map(Node.string)).toEqual(['AXB', '']);
      expect(f.editor.children[1]).toMatchObject({ type: BlockType.SubpageBlock, data: { view_id: 'child-copy' } });
      expect(yDocToSlateContent(f.editor.sharedRoot.doc!)?.children).toEqual(f.editor.children);
      expect(f.editor.undoManager.undoStack).toHaveLength(1);

      f.editor.undo();
      expect(f.editor.children.map(Node.string)).toEqual(['AB']);
      f.editor.redo();
      expect(f.editor.children.map(Node.string)).toEqual(['AXB', '']);
      expect(notify.error).not.toHaveBeenCalled();
    } finally {
      f.dispose();
    }
  }
);

it('preserves a leading code block when a mixed fragment includes a subpage', async () => {
  const f = setup();
  try {
    f.editor.insertData(
      clipboardData([block(BlockType.CodeBlock, 'X'), block(BlockType.SubpageBlock, '', { view_id: 'child' })])
    );
    await settle();
    expect(f.editor.children.map(Node.string)).toEqual(['AB', 'X', '']);
    expect(f.editor.children[1].type).toBe(BlockType.CodeBlock);
  } finally {
    f.dispose();
  }
});

it('puts no subpage into selected table cells, also when they start with code', () => {
  const { editor: tableEditor, ids, doc } = setupSimpleTable();
  const duplicatePage = jest.fn();
  const editor = withSubpages(withInsertData(withReact(tableEditor)), () => ({ duplicatePage } as never));

  doc.transact(() => slateContentInsertToYData(ids()[0][0], 0, [block(BlockType.CodeBlock, 'X')], doc));
  expect(Node.get(editor, [0, 0, 0, 0])).toMatchObject({ type: BlockType.CodeBlock });
  const before = JSON.stringify(editor.children);

  editor.select({
    anchor: { path: [0, 0, 0, 0, 0, 0], offset: 0 },
    focus: { path: [0, 1, 1, 0, 0, 0], offset: 0 },
  });
  editor.insertData(
    clipboardData([block(BlockType.Paragraph, 'Y'), block(BlockType.SubpageBlock, '', { view_id: 'child' })], 'Y')
  );
  expect(notify.error).toHaveBeenCalledTimes(1);
  expect(duplicatePage).not.toHaveBeenCalled();
  expect(JSON.stringify(editor.children)).toBe(before);
});

it.each(['known Form', 'fresh Form', 'failed preflight', 'empty container'] as const)(
  'shows reviewed duplication guidance when pasting a subpage with a %s', async (failure) => {
    const f = setup();
    const form: View = {
      view_id: 'form', name: 'Form', layout: ViewLayout.Form, children: [],
      icon: null, extra: null, is_published: false, is_private: false,
    };
    const source: View = { ...form, view_id: 'child', layout: ViewLayout.Document, children: [form] };
    const loadFreshView = jest.fn().mockResolvedValue(source);
    const unavailable = failure === 'known Form' || failure === 'fresh Form';

    if (failure === 'failed preflight') loadFreshView.mockRejectedValue(new Error('SQLSTATE: private diagnostic'));
    if (failure === 'empty container') {
      loadFreshView.mockResolvedValue({
        ...source, layout: ViewLayout.Grid, extra: { is_database_container: true, is_space: false }, children: [],
      });
    }

    (f.context.duplicatePage as jest.Mock).mockImplementation((viewId: string) => assertGenericDeepDuplicateIsSafe({
      workspaceId: f.context.workspaceId,
      viewId,
      knownView: failure === 'known Form' ? source : undefined,
      loadFreshView,
    }));

    try {
      f.editor.insertData(clipboardData([block(BlockType.SubpageBlock, '', { view_id: 'child' })]));
      await settle();
      expect(notify.error).toHaveBeenCalledTimes(1);
      expect(notify.error).toHaveBeenCalledWith(
        unavailable ? FORM_DEEP_DUPLICATE_UNAVAILABLE_MESSAGE : FORM_DEEP_DUPLICATE_CHECK_FAILED_MESSAGE
      );
      expect(f.editor.children.map(Node.string)).toEqual(['AB']);
      expect(f.context.deletePage).not.toHaveBeenCalled();
    } finally {
      f.dispose();
    }
  }
);

it('keeps unreviewed errors hidden when subpage duplication fails', async () => {
  const f = setup();

  (f.context.duplicatePage as jest.Mock).mockRejectedValue(new Error('SQLSTATE: private duplication diagnostic'));
  try {
    f.editor.insertData(clipboardData([block(BlockType.SubpageBlock, '', { view_id: 'child' })]));
    await settle();
    expect(notify.error).toHaveBeenCalledWith('Something went wrong. Contact support if this keeps happening.');
    expect(f.editor.children.map(Node.string)).toEqual(['AB']);
  } finally {
    f.dispose();
  }
});

it.each(['removed', 'unmounted', 'read-only'])(
  'rolls back cut-page moves when the insertion target is %s',
  async (reason) => {
    const f = setup();
    let finishMove!: () => void;
    (f.context.movePage as jest.Mock).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishMove = resolve;
        })
    );
    try {
      f.editor.insertData(clipboardData([block(BlockType.SubpageBlock, '', { view_id: 'child', was_cut: true })]));
      await settle();
      expect(f.context.movePage).toHaveBeenCalledWith('child', 'parent');
      if (reason === 'removed') CustomEditor.deleteBlock(f.editor, f.editor.children[0].blockId!);
      if (reason === 'unmounted') f.editor.disconnect();
      if (reason === 'read-only') f.editor.readOnly = true;
      const undoCount = f.editor.undoManager.undoStack.length;
      finishMove();
      await settle();

      expect(f.context.movePage).toHaveBeenLastCalledWith('child', 'source');
      expect(f.context.deletePage).toHaveBeenCalledWith('child');
      expect(f.editor.children.every((node) => node.type !== BlockType.SubpageBlock)).toBe(true);
      expect(f.editor.undoManager.undoStack).toHaveLength(undoCount);
      expect(notify.error).not.toHaveBeenCalled();
    } finally {
      f.dispose();
    }
  }
);
