/**
 * Views that are open in one tab. They share what opens databases, but every view has a loader of its own
 * for pages, which fails as soon as the view is closed.
 */
import { act, render } from '@testing-library/react';
import { ReactNode, useLayoutEffect } from 'react';
import * as Y from 'yjs';

import { DatabaseContext, DatabaseContextState } from '@/application/database-yjs/context';
import { plainToYCondition } from '@/application/database-yjs/dashboard-private';
import { CalculationType, FieldType, RollupDisplayMode } from '@/application/database-yjs/database.type';
import {
  useCellSelector,
  useFieldCellsByRowsSelector,
  useGridGroupingSelector,
  useRowOrdersSelector,
} from '@/application/database-yjs/selector';
import { YDoc } from '@/application/types';

import { cellsIn, databaseDoc, Failure, listRows, rowDoc, VIEW_ID } from './database-documents';

export const text = (data: string) => ({ field_type: FieldType.RichText, data });
export const link = (...ids: string[]) => ({ field_type: FieldType.Relation, data: ids });

export const NAME = { id: 'name', ty: FieldType.RichText, is_primary: true, type_option: {} };

/** A relation has the id and the name of the database that it leads to. */
export const relation = (databaseId: string) => ({
  id: databaseId,
  name: databaseId,
  ty: FieldType.Relation,
  type_option: { [FieldType.Relation]: { database_id: databaseId } },
});

/** Counts the pages that have something in `target`, unless `option` says otherwise. */
export const rollup = (id: string, databaseId: string, target = 'name', option: Record<string, unknown> = {}) => ({
  id,
  name: id,
  ty: FieldType.Rollup,
  type_option: {
    [FieldType.Rollup]: {
      relation_field_id: databaseId,
      target_field_id: target,
      show_as: RollupDisplayMode.Calculated,
      calculation_type: CalculationType.CountNonEmpty,
      ...option,
    },
  },
});

export const formula = (id: string, expression: string) => ({
  id,
  name: id,
  ty: FieldType.Formula,
  type_option: { [FieldType.Formula]: { expression } },
});

interface Database {
  fields: { id: string }[];
  /** The cells of every row. */
  rows: Record<string, Record<string, unknown>>;
}

export interface ViewOptions {
  /** What `shown` tells: how many rows are left by the filters, the groups, or the values of the first field. */
  shows?: 'cells' | 'rows' | 'groups' | 'calculation';
  /** The fields of the cells in the view. */
  fields?: string[];
  /** Only these rows. */
  rows?: string[];
  settings?: Record<string, unknown>;
  /** Something else that the view shows. */
  children?: ReactNode;
}

export function openTab(databases: Record<string, Database>, { pageTakes = 0 }: { pageTakes?: number } = {}) {
  const start = Date.now();
  /** Databases that cannot be opened at the moment. */
  const away: Record<string, Failure> = {};
  const requests: { databaseId: string; at: number }[] = [];
  const pageReads: { isOpen: boolean; at: number }[] = [];
  const seconds = () => Math.round((Date.now() - start) / 100) / 10;
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const docOf = (databaseId: string, rows: string[], settings?: Record<string, unknown>) => {
    const fields = Object.fromEntries(databases[databaseId].fields.map((field) => [field.id, field]));
    const doc = databaseDoc({ id: databaseId, fields, view: settings });

    listRows(doc, rows);
    return doc;
  };

  const docs: Record<string, YDoc> = {};
  const pages: Record<string, YDoc> = {};

  Object.entries(databases).forEach(([databaseId, { rows }]) => {
    docs[databaseId] = docOf(databaseId, Object.keys(rows));
    Object.entries(rows).forEach(([id, cells]) => {
      pages[id] = rowDoc({ id, cells });
    });
  });

  const loadView = async (databaseId: string) => {
    requests.push({ databaseId, at: seconds() });
    if (away[databaseId]) {
      const { error, takes } = away[databaseId];

      await sleep(takes);
      if (away[databaseId]) throw error;
    }

    return docs[databaseId];
  };

  const getViewIdFromDatabaseId = async (databaseId: string): Promise<string | null> => databaseId;

  function open(
    databaseId: string,
    { shows = 'cells', fields = [], rows = Object.keys(databases[databaseId].rows), settings, children }: ViewOptions,
    loaders: Partial<DatabaseContextState> = {}
  ) {
    const cells = new Map<string, { data?: unknown; isWaiting?: boolean } | undefined>();
    const rowOrders = rows.map((id) => ({ id, height: 36 }));
    let shown: unknown;
    let isOpen = false;
    const createRow = async (rowKey: string) => {
      pageReads.push({ isOpen, at: seconds() });
      if (!isOpen) throw new Error('Failed to create row doc');
      if (pageTakes) await sleep(pageTakes);
      return pages[rowKey.split('_rows_')[1]];
    };

    const context: DatabaseContextState = {
      databaseDoc: docOf(databaseId, rows, settings),
      databasePageId: VIEW_ID,
      activeViewId: VIEW_ID,
      readOnly: false,
      rowMap: Object.fromEntries(rows.map((id) => [id, pages[id]])),
      ensureRow: async (rowId) => pages[rowId],
      workspaceId: 'workspace',
      getViewIdFromDatabaseId,
      loadView,
      createRow,
      ...loaders,
    };

    function Life() {
      useLayoutEffect(() => {
        isOpen = true;
        return () => {
          isOpen = false;
        };
      }, []);
      return null;
    }

    function Cell({ rowId, fieldId }: { rowId: string; fieldId: string }) {
      cells.set(`${rowId}:${fieldId}`, useCellSelector({ rowId, fieldId }));
      return null;
    }

    function Rows() {
      shown = useRowOrdersSelector()?.length;
      return null;
    }

    function Groups() {
      shown = useGridGroupingSelector().groups.map((group) => group.label);
      return null;
    }

    function Calculation({ fieldId }: { fieldId: string }) {
      shown = [...new Set(useFieldCellsByRowsSelector(fieldId, rowOrders).cells?.values())];
      return null;
    }

    const view = render(
      <DatabaseContext.Provider value={context}>
        <Life />
        {children}
        {shows === 'rows' && <Rows />}
        {shows === 'groups' && <Groups />}
        {shows === 'calculation' && <Calculation fieldId={fields[0]} />}
        {rows.flatMap((rowId) =>
          (shows === 'calculation' ? fields.slice(1) : fields).map((fieldId) => (
            <Cell fieldId={fieldId} key={rowId + fieldId} rowId={rowId} />
          ))
        )}
      </DatabaseContext.Provider>
    );
    const cell = (rowId: string, fieldId: string) => String(cells.get(`${rowId}:${fieldId}`)?.data ?? '');

    return {
      context,
      cell,
      isWaiting: (rowId: string, fieldId: string) => Boolean(cells.get(`${rowId}:${fieldId}`)?.isWaiting),
      /** What the cells of a property show, each value only once. */
      values: (fieldId: string) => [...new Set(rows.map((rowId) => cell(rowId, fieldId)))],
      shown: () => shown,
      close: () => view.unmount(),
    };
  }

  return {
    away,
    /** The rows of all databases by their id. */
    pages,
    /** When a database was asked for, in seconds. */
    requests: (databaseId: string) =>
      requests.filter((request) => request.databaseId === databaseId).map(({ at }) => at),
    /** How often a page was read by a view that was closed already. */
    lateReads: () => pageReads.filter(({ isOpen }) => !isOpen).length,
    open,
    /** Closes the document of a database, as the app does without access. The next one has these rows. */
    closeDatabase: (databaseId: string, rows = Object.keys(databases[databaseId].rows)) => {
      const closed = docs[databaseId];

      docs[databaseId] = docOf(databaseId, rows);
      act(() => closed.destroy());
    },
    /** Somebody else edits a page. */
    edit: (rowId: string, fieldId: string, cell: Record<string, unknown>) =>
      act(() => void cellsIn(pages[rowId]).set(fieldId, plainToYCondition(cell) as Y.Map<unknown>)),
  };
}

export const pass = async (ms: number, step = 500) => {
  for (let passed = 0; passed < ms; passed += step) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(Math.min(step, ms - passed));
    });
  }
};
