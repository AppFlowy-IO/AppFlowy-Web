import { act, render, screen, waitFor } from '@testing-library/react';

import {
  DatabaseContext,
  DatabaseContextState,
  DatabaseSearchQueryContext,
  useCellSelector,
  useFieldCellsByRowsSelector,
  useRowOrdersSelector,
} from '@/application/database-yjs';
import { RollupCell as RollupCellType } from '@/application/database-yjs/cell.type';
import { FieldType, FilterType, RollupDisplayMode, SortCondition } from '@/application/database-yjs/database.type';
import { CheckboxFilterCondition } from '@/application/database-yjs/fields/checkbox/checkbox.type';
import { PersonFilterCondition } from '@/application/database-yjs/fields/person/person.type';
import { publishedDatabasePayload } from '@/application/publish-snapshot/__fixtures__/published-page-snapshots';
import { createDatabaseYjsRenderDocsFromSnapshot } from '@/application/publish-snapshot/database-yjs-render-bridge';
import { normalizePublishedPageSnapshot } from '@/application/publish-snapshot/normalize';
import type { PublishedDatabaseSnapshot, PublishedJsonObject } from '@/application/publish-snapshot/types';
import { UIVariant, YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';
import { AttributionCell } from '@/components/database/components/cell/attribution';
import { RollupCell } from '@/components/database/components/cell/rollup';

const NAME = 'published-name-field-id';
/** Whoever answered a form without a name. */
const ANONYMOUS = '00000000-0000-0000-0000-000000000000';
/** The rows in the order of the page, with who made them and who changed them last. */
const ROWS = [
  ['Plan', '612839201736192003', '612839201736192003'],
  ['Budget', '612839201736192001', '612839201736192003'],
  ['Notes', '612839201736192002', '612839201736192001'],
  ['Import', '9007199254740991', '9007199254740991'],
] as const;

/** A published database with rows of several people, and the conditions of its view. */
function publishedDatabase(conditions: PublishedJsonObject = {}) {
  const payload = JSON.parse(JSON.stringify(publishedDatabasePayload));
  const { databaseId, raw } = payload.database;
  const [[viewId, view]] = Object.entries<PublishedJsonObject>(raw.database[YjsDatabaseKey.views]);
  const [row] = Object.values<Record<string, PublishedJsonObject>>(raw.rows);
  const property = (id: string, name: string, type: FieldType, option: PublishedJsonObject = {}) => ({
    [YjsDatabaseKey.id]: id,
    [YjsDatabaseKey.name]: name,
    [YjsDatabaseKey.type]: type,
    [YjsDatabaseKey.type_option]: { [String(type)]: option },
  });

  Object.assign(raw.database[YjsDatabaseKey.fields], {
    creator: property('creator', 'Created by', FieldType.CreatedBy),
    editor: property('editor', 'Last edited by', FieldType.LastEditedBy),
    credit: property('credit', 'Credit', FieldType.Formula, {
      [YjsDatabaseKey.expression]: '"Made by " + prop("Created by").join(", ")',
    }),
    authored: property('authored', 'Has an author', FieldType.Formula, {
      [YjsDatabaseKey.expression]: 'not(empty(prop("Created by")))',
    }),
    others: property('others', 'Changed by others', FieldType.Formula, {
      [YjsDatabaseKey.expression]: 'prop("Created by") != prop("Last edited by")',
    }),
    links: property('links', 'Links', FieldType.Relation, { database_id: databaseId }),
    makers: property('makers', 'Made the links', FieldType.Rollup, {
      relation_field_id: 'links',
      target_field_id: 'creator',
      [YjsDatabaseKey.show_as]: RollupDisplayMode.OriginalList,
    }),
    team: property('team', 'Team', FieldType.Person),
    helpers: property('helpers', 'Helpers', FieldType.Rollup, {
      relation_field_id: 'links',
      target_field_id: 'team',
      [YjsDatabaseKey.show_as]: RollupDisplayMode.OriginalList,
    }),
    crew: property('crew', 'Crew', FieldType.Formula, {
      [YjsDatabaseKey.expression]: `prop("Helpers").join(", ") + " and " + prop("Helpers").length() + " in total"`,
    }),
  });
  Object.assign(view, conditions, {
    [YjsDatabaseKey.row_orders]: ROWS.map(([id]) => ({ id, height: 36 })),
  });
  raw.rows = Object.fromEntries(
    ROWS.map(([id, creator, editor]) => [
      id,
      {
        ...row,
        [YjsEditorKey.database_row]: {
          ...row[YjsEditorKey.database_row],
          [YjsDatabaseKey.id]: id,
          [YjsDatabaseKey.created_by]: creator,
          [YjsDatabaseKey.last_edited_by]: editor,
          [YjsDatabaseKey.cells]: {
            [NAME]: { [YjsDatabaseKey.field_type]: 0, [YjsDatabaseKey.data]: id },
            team: {
              [YjsDatabaseKey.field_type]: FieldType.Person,
              [YjsDatabaseKey.data]: JSON.stringify([id === 'Notes' ? ANONYMOUS : `person-${id}`]),
            },
            ...(id === 'Plan' && {
              links: {
                [YjsDatabaseKey.field_type]: FieldType.Relation,
                [YjsDatabaseKey.data]: ['Budget', 'Import', 'Notes'],
              },
            }),
          },
        },
      },
    ])
  );

  const snapshot = normalizePublishedPageSnapshot(payload) as PublishedDatabaseSnapshot;
  const { doc, rowMap } = createDatabaseYjsRenderDocsFromSnapshot(snapshot);
  const context: DatabaseContextState = {
    databaseDoc: doc,
    databasePageId: snapshot.view.viewId,
    activeViewId: snapshot.view.viewId,
    readOnly: true,
    rowMap,
    workspaceId: 'publish',
    variant: UIVariant.Publish,
    getViewIdFromDatabaseId: async () => viewId,
    loadView: async () => doc,
    createRow: async (rowKey) => Object.values(rowMap).find(({ guid }) => guid === rowKey) as YDoc,
  };

  return context;
}

function PublishedRow({ rowId }: { rowId: string }) {
  const name = useCellSelector({ rowId, fieldId: NAME });
  const credit = useCellSelector({ rowId, fieldId: 'credit' });

  return (
    <tr>
      <td>{String(name?.data)}</td>
      <td>
        <AttributionCell fieldId='creator' readOnly rowId={rowId} wrap={false} />
      </td>
      <td>
        <AttributionCell fieldId='editor' readOnly rowId={rowId} wrap={false} />
      </td>
      <td>{String(credit?.data)}</td>
    </tr>
  );
}

function PublishedTable() {
  const rows = useRowOrdersSelector();
  const { cells: credits } = useFieldCellsByRowsSelector('credit', rows);

  return (
    <table>
      <tbody>{rows?.map(({ id }) => <PublishedRow key={id} rowId={id} />)}</tbody>
      <caption>{[...(credits?.values() ?? [])].join('|')}</caption>
    </table>
  );
}

const shownRows = () =>
  screen.queryAllByRole('row').map((row) => Array.from(row.children, (cell) => cell.textContent));

function visit(conditions?: PublishedJsonObject) {
  render(
    <DatabaseContext.Provider value={publishedDatabase(conditions)}>
      <PublishedTable />
    </DatabaseContext.Provider>
  );

  return shownRows();
}

/** The rollup of the first row: the people who made the rows that it links to. */
function PublishedRollup() {
  const cell = useCellSelector({ rowId: 'Plan', fieldId: 'makers' });

  return <RollupCell cell={cell as RollupCellType} fieldId='makers' readOnly rowId='Plan' wrap={false} />;
}

/** The people of a workspace are private: a published page knows their ids, never their names. */
describe('the authors of rows on a published page', () => {
  it('are blank, also in a formula and in what its footer counts', () => {
    expect(visit()).toEqual([
      ['Plan', '', '', 'Made by '],
      ['Budget', '', '', 'Made by '],
      ['Notes', '', '', 'Made by '],
      ['Import', 'AAppFlowy Automation', 'AAppFlowy Automation', 'Made by AppFlowy Automation'],
    ]);
    expect(screen.getByRole('caption').textContent).toBe('Made by |Made by |Made by |Made by AppFlowy Automation');
  });

  it.each([
    ['the author', 'creator', SortCondition.Ascending, ['Import', 'Plan', 'Budget', 'Notes']],
    ['the author, reversed', 'creator', SortCondition.Descending, ['Import', 'Plan', 'Budget', 'Notes']],
    ['a formula with the author', 'credit', SortCondition.Ascending, ['Plan', 'Budget', 'Notes', 'Import']],
  ])('do not order the rows by an invisible name: %s', (_name, fieldId, condition, order) => {
    const rows = visit({ [YjsDatabaseKey.sorts]: [{ id: 'sort', field_id: fieldId, condition }] });

    expect(rows.map(([name]) => name)).toEqual(order);
  });

  it('are still told apart by a filter', () => {
    const rows = visit({
      [YjsDatabaseKey.filters]: [
        {
          id: 'filter',
          field_id: 'creator',
          filter_type: FilterType.Data,
          condition: PersonFilterCondition.PersonContains,
          content: '["612839201736192001"]',
        },
      ],
    });

    expect(rows.map(([name]) => name)).toEqual(['Budget']);
  });

  it.each([
    ['rows that somebody else changed', 'others', ['Budget', 'Notes']],
    ['rows that have an author', 'authored', ['Plan', 'Budget', 'Notes', 'Import']],
  ])('still count for a formula that names nobody: %s', (_name, fieldId, checked) => {
    const rows = visit({
      [YjsDatabaseKey.filters]: [
        {
          id: 'filter',
          field_id: fieldId,
          filter_type: FilterType.Data,
          condition: CheckboxFilterCondition.IsChecked,
          content: '',
        },
      ],
    });

    expect(rows.map(([name]) => name)).toEqual(checked);
  });

  it('are left out of a rollup that lists them', async () => {
    const { container } = render(
      <DatabaseContext.Provider value={publishedDatabase()}>
        <PublishedRollup />
      </DatabaseContext.Provider>
    );

    await screen.findByText('AppFlowy Automation');
    expect(container.textContent).toBe('AAppFlowy Automation');
  });

  it('are left out of a formula about the people of other rows, but counted', async () => {
    const Crew = () => <>{String(useCellSelector({ rowId: 'Plan', fieldId: 'crew' })?.data)}</>;
    const { container } = render(
      <DatabaseContext.Provider value={publishedDatabase()}>
        <Crew />
      </DatabaseContext.Provider>
    );

    await waitFor(() => expect(container.textContent).toBe('Anonymous and 3 in total'));
  });

  it('are not found by their ids', async () => {
    const context = publishedDatabase();
    const search = (query: string) => (
      <DatabaseContext.Provider value={context}>
        <DatabaseSearchQueryContext.Provider value={query}>
          <PublishedTable />
        </DatabaseSearchQueryContext.Provider>
      </DatabaseContext.Provider>
    );
    const { rerender } = render(search('automation'));

    // The first row is found by its rollup, as soon as that is computed.
    await waitFor(() => expect(shownRows().map(([name]) => name)).toEqual(['Plan', 'Import']));
    await act(async () => rerender(search('612839201736192001')));
    expect(shownRows()).toEqual([]);
  });
});
