/** Documents of databases and pages, and answers of the server, for tests of everything that reads databases. */
import * as Y from 'yjs';

import { ERROR_CODE } from '@/application/constants';
import { plainToYCondition } from '@/application/database-yjs/dashboard-private';
import { FieldType } from '@/application/database-yjs/database.type';
import { setYMapBigInt } from '@/application/database-yjs/yjs-bigint';
import type { APIError } from '@/application/services/js-services/http/core';
import {
  YDatabase,
  YDatabaseFields,
  YDatabaseRow,
  YDatabaseView,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
} from '@/application/types';

export const DATABASE_ID = '5f0d6c1e-0000-4000-9000-000000000000';
export const VIEW_ID = 'view';

/** A database with one view, and `fields` as documents have them. */
export function databaseDoc({
  id = DATABASE_ID,
  view = {},
  fields = {},
}: { id?: string; view?: Record<string, unknown>; fields?: Record<string, unknown> } = {}): YDoc {
  const doc = new Y.Doc() as YDoc;

  doc.getMap(YjsEditorKey.data_section).set(
    YjsEditorKey.database,
    plainToYCondition({
      [YjsDatabaseKey.id]: id,
      [YjsDatabaseKey.fields]: fields,
      [YjsDatabaseKey.views]: { [VIEW_ID]: { [YjsDatabaseKey.id]: VIEW_ID, [YjsDatabaseKey.layout]: 0, ...view } },
    })
  );
  return doc;
}

/** A database with several views by their id, for example its tabs and the view of a dashboard widget. */
export function databaseWithViews(views: Record<string, Record<string, unknown>>, id = DATABASE_ID): YDoc {
  const doc = new Y.Doc() as YDoc;

  doc.getMap(YjsEditorKey.data_section).set(
    YjsEditorKey.database,
    plainToYCondition({
      [YjsDatabaseKey.id]: id,
      [YjsDatabaseKey.fields]: {},
      [YjsDatabaseKey.views]: Object.fromEntries(
        Object.entries(views).map(([viewId, view]) => [
          viewId,
          { [YjsDatabaseKey.id]: viewId, [YjsDatabaseKey.layout]: 0, ...view },
        ])
      ),
    })
  );
  return doc;
}

export function databaseIn(doc: YDoc): YDatabase {
  return doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase;
}

export function viewIn(doc: YDoc): YDatabaseView {
  return databaseIn(doc).get(YjsDatabaseKey.views).get(VIEW_ID);
}

/** Gives the view of a database these rows. */
export function listRows(doc: YDoc, ids: readonly string[]) {
  viewIn(doc).set(YjsDatabaseKey.row_orders, Y.Array.from(ids.map((id) => ({ id, height: 36 }))) as never);
}

/** A document of a row with `row` as its content. */
export function rowDoc(row: Record<string, unknown>): YDoc {
  const doc = new Y.Doc() as YDoc;

  doc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database_row, plainToYCondition(row));
  return doc;
}

export function rowIn(doc: YDoc): YDatabaseRow {
  return doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow;
}

/** The cells of a row, to edit them as somebody else would. */
export function cellsIn(doc: YDoc): Y.Map<Y.Map<unknown>> {
  return rowIn(doc).get(YjsDatabaseKey.cells) as unknown as Y.Map<Y.Map<unknown>>;
}

/** `value` in a document, so that it reads as it does in the app. */
function inDocument<T>(value: Record<string, unknown>): T {
  const root = new Y.Doc().getMap('data');

  root.set('value', plainToYCondition(value));
  return root.get('value') as T;
}

/** Turns the whole numbers of a map into integers, as other apps store them. Yjs gives them as `bigint`. */
export function storeIntegers(map: Y.Map<unknown>) {
  [...map.entries()].forEach(([key, value]) => {
    if (value instanceof Y.Map) storeIntegers(value);
    else if (value instanceof Y.Array) value.forEach((child) => child instanceof Y.Map && storeIntegers(child));
    else if (Number.isInteger(value)) setYMapBigInt(map, key, BigInt(value as number));
  });
}

/** Properties by their id, with their type and the settings of that type. */
export function propertiesOf(fields: Record<string, { type: FieldType; option?: Record<string, unknown> }>) {
  return inDocument<YDatabaseFields>(
    Object.fromEntries(
      Object.entries(fields).map(([id, { type, option }]) => [
        id,
        { id, name: id, ty: type, type_option: { [type]: option ?? {} } },
      ])
    )
  );
}

/** An answer of the server with a code. */
export function serverError(code: number, rest: Partial<APIError> = {}): APIError {
  return { code, message: `error ${code}`, sourceDomain: 'appflowy.server', httpStatus: 200, ...rest };
}

export const CONNECTION_LOST: APIError = {
  code: -1,
  message: 'Network Error',
  sourceDomain: 'transport',
  transportFailure: 'network',
};

export const BUSY = serverError(ERROR_CODE.RETRY_LATER, { retryAfterSecs: 2 });

export interface Failure {
  error: unknown;
  /** How long the app tries before it says so, in ms. */
  takes: number;
}

/** How opening a database fails. */
export const NOT_FOUND: Failure = { error: serverError(ERROR_CODE.RECORD_NOT_FOUND, { httpStatus: 404 }), takes: 3_400 };
export const NO_CONNECTION: Failure = { error: CONNECTION_LOST, takes: 24_600 };
export const NO_ACCESS: Failure = {
  error: serverError(ERROR_CODE.NOT_HAS_PERMISSION, { httpStatus: 403 }),
  takes: 10,
};
