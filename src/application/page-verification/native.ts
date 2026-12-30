import { nanoid } from 'nanoid';
import * as Y from 'yjs';

import { DEFAULT_FIELD_WRAP } from '@/application/database-yjs/const';
import { FieldType, FieldVisibility } from '@/application/database-yjs/database.type';
import { createDatabaseHistoryOrigin } from '@/application/database-yjs/history';
import { ClientValidationError } from '@/application/errors/client-validation-error';
import { YDatabase, YDatabaseField, YDatabaseFieldTypeOption, YMapFieldTypeOption, YjsDatabaseKey } from '@/application/types';

export function isVerificationField(field: YDatabaseField | null | undefined): boolean {
  return Number(field?.get(YjsDatabaseKey.type)) === FieldType.Verification;
}

export function getVerificationPropertyId(field: YDatabaseField | undefined): string {
  const id = field?.get(YjsDatabaseKey.type_option)?.get(String(FieldType.Verification))?.get(YjsDatabaseKey.property_id);

  return typeof id === 'string' ? id : '';
}

export function getVerificationSourceType(field: YDatabaseField): FieldType {
  const value = field.get(YjsDatabaseKey.type_option)?.get(String(FieldType.Verification))?.get(YjsDatabaseKey.previous_field_type);
  const type = Number(value);

  return value !== undefined && Number.isInteger(type) && FieldType[type] !== undefined && type !== FieldType.Verification
    ? type as FieldType
    : FieldType.RichText;
}

/** Smallest field ID first: every client reads the same order from the same document. */
function verificationFields(database: YDatabase | undefined): YDatabaseField[] {
  return Array.from(database?.get(YjsDatabaseKey.fields)?.entries() ?? [])
    .filter(([, field]) => isVerificationField(field))
    .sort(([left], [right]) => (left < right ? -1 : 1))
    .map(([, field]) => field);
}

/**
 * The columns that show the records of a Cloud property. Two people who add it at the same moment
 * create two of them, and both are right: a record belongs to the property, not to a column.
 */
export function findBoundVerificationFields(database: YDatabase | undefined, propertyId: string | undefined) {
  if (!propertyId) return [];
  return verificationFields(database).filter((field) => getVerificationPropertyId(field) === propertyId);
}

/**
 * The one column that settings of a view and setup use, the same on every client: the first bound
 * column, or the first of all while none is bound.
 */
export function findVerificationField(database: YDatabase | undefined, propertyId?: string): YDatabaseField | undefined {
  return findBoundVerificationFields(database, propertyId)[0] ?? verificationFields(database)[0];
}

/** One column is enough for a database. Clients add no second one, they only cope with it. */
export function ensureVerificationFieldAvailable(database: YDatabase): void {
  if (verificationFields(database).length) throw new Error('A Verification property already exists');
}

/** The column that a confirmation is about, as it was when the user was asked. */
export type VerificationColumn = {
  fieldId: string;
  propertyId: string;
  /** The records outlive this column: another one shows them as well, or this one is not connected to them. */
  keepsRecords: boolean;
};

/**
 * Undefined for a property of another type. `currentPropertyId` is empty when Cloud has no property, and
 * undefined as long as nobody knows.
 */
export function readVerificationColumn(
  database: YDatabase | undefined,
  fieldId: string,
  currentPropertyId?: string
): VerificationColumn | undefined {
  const field = database?.get(YjsDatabaseKey.fields)?.get(fieldId);

  if (!field || !isVerificationField(field)) return undefined;
  const propertyId = getVerificationPropertyId(field);
  const isShared = findBoundVerificationFields(database, propertyId).length > 1;

  // A column without a property, such as that of a copied database, has no records to lose.
  const isDisconnected = !propertyId || (currentPropertyId !== undefined && propertyId !== currentPropertyId);

  return { fieldId, propertyId, keepsRecords: isShared || isDisconnected };
}

export type VerificationFieldGuard = {
  /** Recheck the authenticated editor after asynchronous preparation. */
  assertEditable?: () => void;
  /**
   * The step that cannot be taken back, such as deleting the records in Cloud. It runs once everything
   * the change needs is ready. After it only the column itself can stop the change.
   */
  beforeChange?: () => Promise<void>;
  /** Cloud keeps the records, so that undo can bring the column back as it was. */
  undoable?: boolean;
  expectedFieldType?: FieldType;
  expectedVerificationPropertyId?: string;
  verificationPropertyId?: string;
};

/** Checked again in the synchronous Yjs mutation after every Cloud or row-load await. */
export function assertFieldMutation(field: YDatabaseField | undefined, guard: VerificationFieldGuard = {}): void {
  guard.assertEditable?.();
  if (!field) throw new Error('Field not found');
  const type = Number(field.get(YjsDatabaseKey.type));

  if (guard.expectedFieldType !== undefined && type !== guard.expectedFieldType) {
    throw new Error('Field type changed while preparing the conversion');
  }

  if (isVerificationField(field) && (
    guard.expectedFieldType !== FieldType.Verification ||
    guard.expectedVerificationPropertyId === undefined ||
    guard.expectedVerificationPropertyId !== getVerificationPropertyId(field)
  )) throw new ClientValidationError('VERIFICATION_CHANGED');
}

/** Bind only metadata. Existing cell payloads and all other type options remain untouched. */
export function bindVerificationField(database: YDatabase, field: YDatabaseField, propertyId: string): void {
  if (!propertyId) throw new Error('Verification requires a Cloud property generation');
  if (field.get(YjsDatabaseKey.is_primary)) throw new Error('The primary property cannot become Verification');
  // Reconnecting a column is not adding one: it may stay beside another.
  if (!isVerificationField(field)) ensureVerificationFieldAvailable(database);
  let options = field.get(YjsDatabaseKey.type_option);

  if (!options) {
    options = new Y.Map() as YDatabaseFieldTypeOption;
    field.set(YjsDatabaseKey.type_option, options);
  }

  let option = options.get(String(FieldType.Verification));

  if (!option) {
    option = new Y.Map() as YMapFieldTypeOption;
    options.set(String(FieldType.Verification), option);
  }

  if (!isVerificationField(field)) option.set(YjsDatabaseKey.previous_field_type, Number(field.get(YjsDatabaseKey.type)));
  option.set(YjsDatabaseKey.property_id, propertyId);
  field.set(YjsDatabaseKey.type, FieldType.Verification);
}

/** Connects every column, because a restored version can have disconnected several of them. */
export function bindVerificationFields(database: YDatabase, propertyId: string): void {
  verificationFields(database).forEach((field) => bindVerificationField(database, field, propertyId));
}

/** Unique in this document. Another client can still add one at the same moment. */
export function createNativeVerificationField(database: YDatabase, propertyId: string): string {
  if (!propertyId) throw new Error('Verification requires a Cloud property generation');
  const fieldId = nanoid(6);

  database.doc!.transact(() => {
    ensureVerificationFieldAvailable(database);
    const fields = database.get(YjsDatabaseKey.fields);
    const field = new Y.Map() as YDatabaseField;
    const now = String(Math.floor(Date.now() / 1000));

    field.set(YjsDatabaseKey.id, fieldId);
    field.set(YjsDatabaseKey.name, 'Verification');
    field.set(YjsDatabaseKey.type, FieldType.RichText);
    field.set(YjsDatabaseKey.is_primary, false);
    field.set(YjsDatabaseKey.created_at, now);
    field.set(YjsDatabaseKey.last_modified, now);
    fields.set(fieldId, field);
    bindVerificationField(database, field, propertyId);
    database.get(YjsDatabaseKey.views)?.forEach((view) => {
      view.get(YjsDatabaseKey.field_orders)?.push([{ id: fieldId }]);
      const setting = new Y.Map();

      setting.set(YjsDatabaseKey.visibility, FieldVisibility.AlwaysShown);
      setting.set(YjsDatabaseKey.wrap, DEFAULT_FIELD_WRAP);
      view.get(YjsDatabaseKey.field_settings)?.set(fieldId, setting);
    });
  }, 'verification.create');
  return fieldId;
}

/** Only a deletion that leaves the records alone can be undone. */
export function deleteNativeVerificationField(
  database: YDatabase,
  { fieldId, propertyId, keepsRecords }: VerificationColumn
): void {
  database.doc!.transact(() => {
    const fields = database.get(YjsDatabaseKey.fields);

    assertFieldMutation(fields.get(fieldId), {
      expectedFieldType: FieldType.Verification,
      expectedVerificationPropertyId: propertyId,
    });
    fields.delete(fieldId);
    database.get(YjsDatabaseKey.views)?.forEach((view) => {
      const orders = view.get(YjsDatabaseKey.field_orders);
      const index = orders?.toArray().findIndex((order) => order.id === fieldId);

      if (index !== undefined && index >= 0) orders.delete(index);
      view.get(YjsDatabaseKey.field_settings)?.delete(fieldId);
      // Query leaves retain their field type, so deleted fields cannot match new fields.
      for (const values of [view.get(YjsDatabaseKey.filters), view.get(YjsDatabaseKey.sorts)]) {

        for (let i = (values?.length ?? 0) - 1; i >= 0; i--) {
          if (values.get(i).get(YjsDatabaseKey.field_id) === fieldId) values.delete(i);
        }
      }
    });
  }, createDatabaseHistoryOrigin({ type: 'field.delete', fieldId, policy: keepsRecords ? 'capture' : 'skip' }));
}
