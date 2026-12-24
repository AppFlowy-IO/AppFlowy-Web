import { fireEvent, render, screen } from '@testing-library/react';

import { BlockType, UIVariant } from '@/application/types';
import type { DatabaseNode } from '@/components/editor/editor.type';

import { DatabaseSources } from '../DatabaseSources';

const mockCatalog = jest.fn();
let mockVariant = UIVariant.App;
let mockAllowed = true;

jest.mock('slate-react', () => ({ useSlateStatic: () => ({}) }));
jest.mock('@/application/database-yjs/creation/create-linked-default-view', () => ({}));
jest.mock('@/application/services/domains/view', () => ({
  getWorkspaceDatabaseCatalog: () => mockCatalog(),
  getDatabaseContainerEntries: (items: unknown) => items,
}));
jest.mock('@/components/editor/EditorContext', () => ({
  useEditorContext: () => ({ workspaceId: 'team', viewId: 'launch', variant: mockVariant, navigateToView: jest.fn() }),
}));
jest.mock('@/components/editor/utils/block-creation-target', () => ({}));
jest.mock('@/components/_shared/outline/utils', () => ({}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_: string, text: string) => text }) }));
jest.mock('../../hooks/useEmbeddedDatabasePermissions', () => ({
  EmbeddedDatabasePermissionsResolver: ({ sourceDatabaseId, children }: {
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

function block() {
  return (
    <DatabaseSources node={node} readOnly>
      {(source) => <span>{source?.view_ids[0] ?? 'grid'}</span>}
    </DatabaseSources>
  );
}

beforeEach(() => {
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
