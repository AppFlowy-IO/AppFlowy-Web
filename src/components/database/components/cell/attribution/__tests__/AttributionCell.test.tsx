import { render, screen } from '@testing-library/react';
import * as Y from 'yjs';

import { touchRowAttribution } from '@/application/database-yjs/attribution';
import { DatabaseContext, DatabaseContextState } from '@/application/database-yjs/context';
import { FieldType } from '@/application/database-yjs/database.type';
import { useFieldType, useRowDataSelector } from '@/application/database-yjs/selector';
import { UIVariant, YDatabaseRow, YjsEditorKey } from '@/application/types';
import { useMentionableUsersWithAutoFetch } from '@/components/database/components/cell/person/useMentionableUsers';

import { AttributionCell } from '../AttributionCell';

jest.mock('@/application/database-yjs/selector', () => ({
  useFieldType: jest.fn(),
  useRowDataSelector: jest.fn(),
}));

jest.mock('@/components/database/components/cell/person/useMentionableUsers', () => ({
  useMentionableUsersWithAutoFetch: jest.fn(),
}));

jest.mock('@/components/ui/avatar', () => ({
  Avatar: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  AvatarFallback: ({ children }: { children: React.ReactNode }) => (
    <span data-testid='attribution-avatar-color-key'>{children}</span>
  ),
  AvatarImage: () => null,
}));

const mockUseFieldType = useFieldType as jest.MockedFunction<typeof useFieldType>;
const mockUseRowDataSelector = useRowDataSelector as jest.MockedFunction<typeof useRowDataSelector>;
const mockUseMentionableUsersWithAutoFetch = useMentionableUsersWithAutoFetch as jest.MockedFunction<
  typeof useMentionableUsersWithAutoFetch
>;

it('reopens a scheduled row without a workspace lookup and keeps its creator after an edit', () => {
  // Rust default_database_row_from_row(Row::new_with_creator(..., 9007199254740991), 42).
  // This is a Yrs v1 update with two signed 64-bit fields. Yjs writes edits as strings.
  const update =
    'AQwqACcBBGRhdGEEZGF0YQEnAQRkYXRhBG1ldGEBJwEEZGF0YQdjb21tZW50ASgAKgACaWQBdyQ3OWVlOWMxYi00NWU2LTQ4MjYtYWVi' +
    'ZS1kNTZlNTEyODNhYzQoACoAC2RhdGFiYXNlX2lkAXckNDc5NmZhOTUtOThmNy00MDFkLWI2MzgtZmYwMTI2NzEyODA2KAAqAAZoZWln' +
    'aHQBegAAAAAAAAA8KAAqAAp2aXNpYmlsaXR5AXgoACoACmNyZWF0ZWRfYXQBegAAAABpVbkAKAAqAA1sYXN0X21vZGlmaWVkAXoAAAAA' +
    'aVW5ACgAKgAKY3JlYXRlZF9ieQF6AB////////8oACoADmxhc3RfZWRpdGVkX2J5AXoAH////////ycAKgAFY2VsbHMBAA==';
  const reopened = new Y.Doc();

  Y.applyUpdate(reopened, new Uint8Array(Buffer.from(update, 'base64')));
  const row = reopened.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow;
  const onTextChange = jest.fn();

  mockUseRowDataSelector.mockReturnValue({ row } as ReturnType<typeof useRowDataSelector>);
  mockUseMentionableUsersWithAutoFetch.mockReturnValue({ loading: false, users: [], usersByUid: new Map() });
  mockUseFieldType.mockImplementation((id) => (id === 'creator' ? FieldType.CreatedBy : FieldType.LastEditedBy));
  const cells = () => (
    <>
      <AttributionCell fieldId='creator' readOnly rowId='row-1' wrap={false} />
      <AttributionCell fieldId='editor' readOnly rowId='row-1' wrap={false} onTextChange={onTextChange} />
    </>
  );
  const { container, rerender } = render(cells());
  const names = () => Array.from(container.querySelectorAll('.attribution-name'), (name) => name.textContent);

  expect(names()).toEqual(['AppFlowy Automation', 'AppFlowy Automation']);
  expect(onTextChange).toHaveBeenLastCalledWith('AppFlowy Automation');
  expect(mockUseMentionableUsersWithAutoFetch).toHaveBeenLastCalledWith(false, '9007199254740991');
  touchRowAttribution(row, '42');
  rerender(cells());
  expect(names()).toEqual(['AppFlowy Automation', 'User 42']);
  expect(mockUseMentionableUsersWithAutoFetch).toHaveBeenLastCalledWith(true, '42');
});

describe('AttributionCell avatar', () => {
  it.each([
    ['the member name', 'Nathan Foo', 'nathan@appflowy.io', 'Nathan Foo'],
    ['the member email when the name is empty', '', 'eva@appflowy.io', 'eva@appflowy.io'],
  ])('uses %s as the fallback color key', (_source, name, email, expectedColorKey) => {
    const row = { get: jest.fn(() => '42') };
    const user = {
      avatar_url: '',
      email,
      name,
      person_id: 'person-42',
      uid: '42',
    };

    mockUseFieldType.mockReturnValue(FieldType.CreatedBy);
    mockUseRowDataSelector.mockReturnValue({ row } as unknown as ReturnType<typeof useRowDataSelector>);
    mockUseMentionableUsersWithAutoFetch.mockReturnValue({
      loading: false,
      users: [user],
      usersByUid: new Map([['42', user]]),
    });

    render(<AttributionCell fieldId='created-by' readOnly rowId='row-1' wrap={false} />);

    expect(screen.getByTestId('attribution-avatar-color-key').textContent).toBe(expectedColorKey);
  });
});

describe('AttributionCell name hook', () => {
  it('marks the name with attribution-name for the list, gallery, feed and timeline card styles', () => {
    const row = { get: jest.fn(() => '42') };
    const user = {
      avatar_url: '',
      email: 'nathan@appflowy.io',
      name: 'Nathan Foo',
      person_id: 'person-42',
      uid: '42',
    };

    mockUseFieldType.mockReturnValue(FieldType.CreatedBy);
    mockUseRowDataSelector.mockReturnValue({ row } as unknown as ReturnType<typeof useRowDataSelector>);
    mockUseMentionableUsersWithAutoFetch.mockReturnValue({
      loading: false,
      users: [user],
      usersByUid: new Map([['42', user]]),
    });

    const { container } = render(<AttributionCell fieldId='created-by' readOnly rowId='row-1' wrap={false} />);

    expect(container.querySelector('.attribution-name')?.textContent).toBe('Nathan Foo');
  });
});

describe('AttributionCell without the name of the author', () => {
  const show = (variant: UIVariant, uid: string) => {
    const onTextChange = jest.fn();

    mockUseFieldType.mockReturnValue(FieldType.CreatedBy);
    mockUseRowDataSelector.mockReturnValue({ row: { get: () => uid } } as unknown as ReturnType<
      typeof useRowDataSelector
    >);
    mockUseMentionableUsersWithAutoFetch.mockReturnValue({ loading: false, users: [], usersByUid: new Map() });
    const { container } = render(
      <DatabaseContext.Provider value={{ variant } as DatabaseContextState}>
        <AttributionCell fieldId='created-by' onTextChange={onTextChange} readOnly rowId='row-1' wrap={false} />
      </DatabaseContext.Provider>
    );

    return { container, onTextChange };
  };

  it('shows a stand-in in the app, where the members may still be loading', () => {
    const { container, onTextChange } = show(UIVariant.App, '612839201736192001');

    expect(container.querySelector('.attribution-name')?.textContent).toBe('User 612839201736192001');
    expect(onTextChange).toHaveBeenLastCalledWith('User 612839201736192001');
  });

  it('is blank on a published page, which has no members', () => {
    const { container, onTextChange } = show(UIVariant.Publish, '612839201736192001');

    expect(container.innerHTML).toBe('');
    expect(onTextChange).toHaveBeenLastCalledWith('');
  });

  it('still names the automation on a published page', () => {
    const { container } = show(UIVariant.Publish, '9007199254740991');

    expect(container.querySelector('.attribution-name')?.textContent).toBe('AppFlowy Automation');
  });
});
