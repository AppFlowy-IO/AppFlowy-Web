import { fireEvent, render, screen, within } from '@testing-library/react';

import { BlockType, UIVariant } from '@/application/types';
import type { DatabaseNode } from '@/components/editor/editor.type';

import { DatabaseSources } from '../DatabaseSources';

const mockFindBlock = jest.fn();
const mockSetNodes = jest.fn();
const mockCatalog = jest.fn();
let mockVariant = UIVariant.App;
let mockAllowed = true;

jest.mock('slate-react', () => ({ useSlateStatic: () => ({ isElementReadOnly: () => false }) }));
jest.mock('slate', () => ({ Transforms: { setNodes: (...args: unknown[]) => mockSetNodes(...args) } }));
jest.mock('@/application/slate-yjs/utils/editor', () => ({ findSlateEntryByBlockId: () => mockFindBlock() }));
jest.mock('@/components/app/contexts/AppOutlineContext', () => ({
  AppOutlineContext: jest.requireActual('react').createContext({ ensureViewVisibleInOutline: jest.fn() }),
}));
jest.mock('@/application/database-yjs/creation/create-linked-default-view', () => ({}));
jest.mock('@/application/services/domains/view', () => ({
  getWorkspaceDatabaseCatalog: () => mockCatalog(),
  getDatabaseContainerEntries: (items: unknown) => items,
}));
jest.mock('@/components/editor/EditorContext', () => ({
  useEditorContext: () => ({
    workspaceId: 'team',
    viewId: 'launch',
    variant: mockVariant,
    navigateToView: jest.fn(),
    loadView: jest.fn(),
    bindViewSync: jest.fn(),
    scheduleDeferredCleanup: jest.fn(),
  }),
}));
jest.mock('@/components/editor/utils/block-creation-target', () => ({}));
jest.mock('@/components/_shared/outline/utils', () => ({}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, text?: string) => text ?? key }) }));
jest.mock('../../hooks/useEmbeddedDatabasePermissions', () => ({
  EmbeddedDatabasePermissionsResolver: ({
    sourceDatabaseId,
    children,
  }: {
    sourceDatabaseId: string;
    children: (permissions: object, access: object) => JSX.Element;
  }) => children({}, { settled: true, canRead: sourceDatabaseId !== 'bugs' || mockAllowed }),
}));

const node = {
  type: BlockType.GridBlock,
  blockId: 'block',
  data: {
    database_id: 'projects',
    view_ids: ['grid'],
    parent_id: 'launch',
    linked_sources: [
      { database_id: 'bugs', view_ids: ['triage'] },
      { database_id: 'tasks', view_ids: ['board'] },
    ],
  },
} as DatabaseNode;

function block(readOnly = true) {
  return (
    <DatabaseSources node={node} readOnly={readOnly}>
      {(source) => <span>{source?.view_ids[0] ?? 'grid'}</span>}
    </DatabaseSources>
  );
}

beforeEach(() => {
  mockSetNodes.mockReset();
  mockFindBlock.mockReset().mockReturnValue([node, [0]]);
  mockAllowed = true;
  mockVariant = UIVariant.App;
  mockCatalog.mockReset().mockResolvedValue([
    { databaseId: 'bugs', container: { name: 'Private tickets' } },
    { databaseId: 'tasks', container: { name: 'Tasks' } },
  ]);
});

it('drops a revoked label and original link, keeping the other sources selectable', async () => {
  const result = render(block());

  fireEvent.click(await screen.findByText('Private tickets'));
  expect(screen.getByText('triage')).toBeTruthy();
  expect(screen.queryByText('document.inlineDatabase.removeSource')).toBeNull();
  expect(screen.getByText('Open original')).toBeTruthy();
  mockAllowed = false;
  result.rerender(block());
  expect(screen.queryByText('Private tickets')).toBeNull();
  expect(screen.queryByText('Open original')).toBeNull();
  fireEvent.click(screen.getByText('Tasks'));
  expect(screen.getByText('board')).toBeTruthy();
});

it('never requests a workspace catalog or renders extra sources for a published document', () => {
  mockVariant = UIVariant.Publish;
  render(block());
  expect(screen.getByText('grid')).toBeTruthy();
  expect(screen.queryByTestId('database-source-tabs')).toBeNull();
  expect(mockCatalog).not.toHaveBeenCalled();
});

it('lets a document editor detach an unavailable source without revealing or deleting its original', async () => {
  mockAllowed = false;
  render(block(false));
  const action = 'document.inlineDatabase.removeSource';

  await screen.findByText('Tasks');
  expect(screen.queryByText(action)).toBeNull();
  fireEvent.click(screen.getByText('Source 2'));
  fireEvent.click(screen.getByText(action));
  const dialog = within(screen.getByRole('dialog'));

  expect(screen.queryByText('Private tickets')).toBeNull();
  expect(mockSetNodes).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByText(action));
  expect(mockSetNodes).toHaveBeenCalledWith(
    expect.anything(),
    { data: { ...node.data, linked_sources: [{ database_id: 'tasks', view_ids: ['board'] }] } },
    { at: [0] }
  );
  expect(screen.getByText('grid')).toBeTruthy();
});

it('does not apply a stale confirmation to another link or a different document', async () => {
  render(block(false));
  const action = 'document.inlineDatabase.removeSource';

  fireEvent.click(await screen.findByText('Tasks'));
  fireEvent.click(screen.getByText(action));
  mockFindBlock.mockReturnValue([{ ...node, data: { ...node.data, parent_id: 'another-page' } }, [1]]);
  fireEvent.click(within(screen.getByRole('dialog')).getByText(action));
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(mockSetNodes).not.toHaveBeenCalled();
});
