import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReactNode } from 'react';
import { createEditor, Element } from 'slate';
import { ReactEditor } from 'slate-react';

import { AtomicCreationPendingError } from '@/application/atomic-creation/journal';
import type { AtomicCreationRecord } from '@/application/atomic-creation/types';
import { ERROR_CODE } from '@/application/constants';
import { createLinkedDefaultDatabaseView } from '@/application/database-yjs/creation/create-linked-default-view';
import { withYjs, YjsEditor } from '@/application/slate-yjs';
import { withTestingYDoc } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { slateContentInsertToYData } from '@/application/slate-yjs/utils/convert';
import { BlockType, CollabOrigin, DatabaseNodeData, DatabaseViewLayout, ViewLayout, YjsEditorKey } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import { EditorContextState } from '@/components/editor/EditorContext';

import ControlsMenu from '../ControlsMenu';

let mockEditor: YjsEditor;
let mockContext: EditorContextState;
let mockSelectedBlockIds: string[];
const mockTranslate = (key: string) => key;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockTranslate }) }));
jest.mock('@/i18n/config', () => ({ i18nInstance: { t: (key: string) => key } }));
jest.mock('slate-react', () => ({
  ...jest.requireActual('slate-react'),
  useSlateStatic: () => mockEditor,
  useSlateSelector: (selector: (editor: YjsEditor) => unknown) => selector(mockEditor),
}));
jest.mock('@/components/editor/EditorContext', () => ({
  useEditorContext: () => mockContext,
  useEditorLocalState: () => ({ selectedBlockIds: mockSelectedBlockIds }),
}));
jest.mock('@/components/_shared/popover', () => ({
  Popover: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
jest.mock('@/components/_shared/notify', () => ({
  notify: { error: jest.fn(), success: jest.fn(), warning: jest.fn() },
}));
jest.mock('@/application/database-yjs/creation/create-linked-default-view', () => ({
  createLinkedDefaultDatabaseView: jest.fn(),
}));
// This suite exercises database duplication; callout writing actions have their own coverage.
jest.mock('../CalloutBlockActions', () => ({ CalloutWritingActions: () => null }));

/** A document with one linked database block, which the open menu acts on. */
function connectEditorWithGrid(data: Record<string, unknown>) {
  const doc = withTestingYDoc('document');

  slateContentInsertToYData(
    'document',
    0,
    [
      {
        type: BlockType.GridBlock,
        data: { parent_id: 'document', view_ids: ['source'], database_id: 'database', ...data },
        children: [{ type: YjsEditorKey.text, children: [{ text: '' }] }],
      } as Element,
    ],
    doc
  );
  mockEditor = withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local });
  mockEditor.connect();
  mockSelectedBlockIds = [mockEditor.children[0].blockId!];
  return doc;
}

it.each([false, true])(
  'closing the menu preserves only the still-connected editor owner (disconnect: %s)',
  async (disconnect) => {
    jest.clearAllMocks();
    const doc = connectEditorWithGrid({});
    let resolveMetadata!: (value: unknown) => void;

    mockContext = {
      workspaceId: 'workspace',
      viewId: 'document',
      readOnly: false,
      loadViewMeta: jest.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveMetadata = resolve;
          })
      ),
    };
    jest.mocked(createLinkedDefaultDatabaseView).mockImplementation(async (intent) => {
      intent.assertCurrent?.();
      return { view_id: 'created', database_id: 'database' };
    });
    const menu = render(<ControlsMenu open anchorEl={null} onClose={() => menu.unmount()} />);

    try {
      fireEvent.click(screen.getByTestId('duplicate'));
      await waitFor(() => expect(mockContext.loadViewMeta).toHaveBeenCalledWith('source'));
      expect(screen.queryByTestId('controls-menu')).toBeNull();
      if (disconnect) mockEditor.disconnect();
      resolveMetadata({ view_id: 'source', parent_view_id: 'document', layout: ViewLayout.Grid });
      if (disconnect) {
        await waitFor(() => expect(notify.error).toHaveBeenCalled());
        expect(notify.success).not.toHaveBeenCalled();
      } else {
        await waitFor(() => expect(notify.success).toHaveBeenCalled());
        expect(mockEditor.children).toHaveLength(2);
        expect(mockEditor.children[1].data).toMatchObject({
          parent_id: 'document',
          view_ids: ['created'],
          database_id: 'database',
        });
        expect(notify.error).not.toHaveBeenCalled();
      }
    } finally {
      menu.unmount();
      mockEditor.disconnect();
      doc.destroy();
    }
  }
);

it('says why the server refused to duplicate the block', async () => {
  jest.clearAllMocks();
  const doc = connectEditorWithGrid({});

  mockContext = {
    workspaceId: 'workspace',
    viewId: 'document',
    readOnly: false,
    loadViewMeta: jest.fn().mockResolvedValue({ view_id: 'source', parent_view_id: 'document', layout: ViewLayout.Grid }),
  };
  jest.mocked(createLinkedDefaultDatabaseView).mockRejectedValue(
    new AtomicCreationPendingError(
      { id: 'record', requestId: 'request', state: 'pending' } as AtomicCreationRecord,
      { code: ERROR_CODE.RECORD_DELETED, message: 'Refused' }
    )
  );
  // The editor of this suite is not on the page.
  jest.spyOn(ReactEditor, 'focus').mockImplementation(() => undefined);
  const menu = render(<ControlsMenu open anchorEl={null} onClose={() => menu.unmount()} />);

  try {
    fireEvent.click(screen.getByTestId('duplicate'));
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('This content was deleted.'));
    expect(mockEditor.children).toHaveLength(1);
  } finally {
    menu.unmount();
    mockEditor.disconnect();
    doc.destroy();
  }
});

describe('duplicating a block with linked databases', () => {
  const linkedSources = [
    { database_id: 'tasks', view_ids: ['tasks-grid', 'tasks-board'] },
    { database_id: 'bugs', view_ids: ['bugs-grid'] },
  ];

  async function duplicateBlock(unavailableViewIds: string[]) {
    jest.clearAllMocks();
    const doc = connectEditorWithGrid({ linked_sources: linkedSources });

    mockContext = {
      workspaceId: 'workspace',
      viewId: 'document',
      readOnly: false,
      loadViewMeta: jest.fn().mockImplementation(async (viewId: string) => ({
        view_id: viewId,
        name: viewId,
        parent_view_id: 'document',
        layout: viewId === 'tasks-board' ? ViewLayout.Board : ViewLayout.Grid,
      })),
    };
    jest.mocked(createLinkedDefaultDatabaseView).mockImplementation(async (intent) => {
      if (unavailableViewIds.includes(intent.sourceViewId)) throw new Error('No access');
      return { view_id: `${intent.sourceViewId}-copy`, database_id: intent.payload.database_id };
    });
    const menu = render(<ControlsMenu open anchorEl={null} onClose={() => menu.unmount()} />);

    try {
      fireEvent.click(screen.getByTestId('duplicate'));
      await waitFor(() => expect(mockEditor.children[1]?.data).toMatchObject({ view_ids: ['source-copy'] }));
      return mockEditor.children.map((node) => node.data as DatabaseNodeData);
    } finally {
      menu.unmount();
      mockEditor.disconnect();
      doc.destroy();
    }
  }

  it('gives the copy its own view for every linked view', async () => {
    const [source, copy] = await duplicateBlock([]);

    expect(copy.linked_sources).toEqual([
      { database_id: 'tasks', view_ids: ['tasks-grid-copy', 'tasks-board-copy'] },
      { database_id: 'bugs', view_ids: ['bugs-grid-copy'] },
    ]);
    expect(source.linked_sources).toEqual(linkedSources);
    expect(createLinkedDefaultDatabaseView).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceViewId: 'tasks-board',
        layout: DatabaseViewLayout.Board,
        payload: { parent_view_id: 'document', database_id: 'tasks', name: 'tasks-board', embedded: true },
      })
    );
    expect(notify.success).toHaveBeenCalled();
    expect(notify.warning).not.toHaveBeenCalled();
  });

  it('leaves out the views it cannot copy and says so', async () => {
    const [, copy] = await duplicateBlock(['tasks-grid', 'bugs-grid']);

    expect(copy.linked_sources).toEqual([{ database_id: 'tasks', view_ids: ['tasks-board-copy'] }]);
    expect(notify.warning).toHaveBeenCalledWith('document.inlineDatabase.linkFailed');
    expect(notify.success).not.toHaveBeenCalled();
    expect(notify.error).not.toHaveBeenCalled();
  });
});
