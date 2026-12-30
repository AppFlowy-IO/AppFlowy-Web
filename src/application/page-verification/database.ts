import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';

import { useDatabaseOptional, useDatabaseContextOptional } from '@/application/database-yjs/context';
import { FieldType } from '@/application/database-yjs/database.type';
import { templatePreview } from '@/application/database-yjs/template/draft-database';
import { usePublishContext } from '@/application/publish';
import * as api from '@/application/services/js-services/http/page-verification-api';
import { YjsDatabaseKey } from '@/application/types';
import { useAuthenticatedUserIdOptional } from '@/components/main/app.hooks';

import { useMayKnowVerification } from './capability';
import {
  assertFieldMutation,
  bindVerificationFields,
  createNativeVerificationField,
  deleteNativeVerificationField,
  ensureVerificationFieldAvailable,
  findVerificationField,
  getVerificationPropertyId,
  readVerificationColumn,
  VerificationColumn,
} from './native';
import { verificationStore } from './store';
import { VerificationPropertyState, VerificationViewSettings } from './types';

export { isVerificationField } from './native';

const emptySettings: VerificationViewSettings = Object.freeze({});

/** Property metadata and claims are Cloud owned; native fields store only the generation binding. */
class PropertyStore {
  value?: VerificationPropertyState;
  listeners = new Set<() => void>();
  private timer?: ReturnType<typeof setInterval>;
  private loading?: Promise<void>;
  private revision = 0;
  constructor(readonly workspaceId: string, readonly databaseId: string, readonly userId: string) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (!this.timer) {
      void this.refreshAfterWrite().catch(() => undefined);
      this.timer = setInterval(() => void this.refresh().catch(() => undefined), 30_000);
    }

    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) {
        clearInterval(this.timer);
        this.timer = undefined;
        this.value = undefined;
        this.revision++;
      }
    };
  };
  snapshot = () => this.value;
  refresh = () => {
    if (!this.listeners.size) return Promise.resolve();
    if (!this.loading) {
      const revision = this.revision;

      this.loading = api
        .getVerificationProperty(this.workspaceId, this.databaseId)
        .then((value) => {
          if (revision !== this.revision) return;
          if (this.value?.property?.id !== value.property?.id) {
            verificationStore(this.workspaceId, this.userId).invalidateDatabase(this.databaseId, !value.property);
          }

          // A poll that brings nothing new must not regroup or recalculate the open views.
          if (JSON.stringify(this.value) === JSON.stringify(value)) return;
          this.value = value;
          this.listeners.forEach((listener) => listener());
        })
        .catch((error) => {
          if (revision !== this.revision) return;
          verificationStore(this.workspaceId, this.userId).invalidateDatabase(this.databaseId);
          this.value = undefined;
          this.listeners.forEach((listener) => listener());
          throw error;
        })
        .finally(() => {
          this.loading = undefined;
        });
    }

    return this.loading;
  };
  async refreshAfterWrite() {
    await this.loading?.catch(() => undefined);
    await this.refresh();
  }
  async create() {
    this.revision++;
    const property = await api.createVerificationProperty(this.workspaceId, this.databaseId);

    await this.refreshAfterWrite().catch(() => undefined);
    return property;
  }
  /** Returns once Cloud has deleted the records: the column has to follow at once, not after another request. */
  async remove(id: string) {
    this.revision++;
    await api.deleteVerificationProperty(this.workspaceId, this.databaseId, id);
    // An answer that Cloud gave before that may still be on its way.
    this.revision++;
    verificationStore(this.workspaceId, this.userId).invalidateDatabase(this.databaseId, true);
    // Until the next answer nobody may bind a column to the deleted property.
    if (this.value?.property?.id === id) {
      this.value = { ...this.value, property: null, views: {} };
      this.listeners.forEach((listener) => listener());
    }

    void this.refreshAfterWrite().catch(() => undefined);
  }
  async clear(id: string) {
    await api.clearVerificationProperty(this.workspaceId, this.databaseId, id);
    verificationStore(this.workspaceId, this.userId).invalidateDatabase(this.databaseId);
  }
  async settings(viewId: string, settings: VerificationViewSettings, id: string) {
    this.revision++;
    await api.setVerificationViewSettings(this.workspaceId, this.databaseId, id, viewId, settings);
    await this.refreshAfterWrite();
  }
}
const stores = new Map<string, PropertyStore>();
const noopSubscribe = () => () => undefined;
const noSnapshot = () => undefined;

export function useDatabaseVerification() {
  const published = usePublishContext();
  const context = useDatabaseContextOptional();
  const database = useDatabaseOptional();
  const userId = useAuthenticatedUserIdOptional();
  const mayKnow = useMayKnowVerification();
  const databaseId = database?.get(YjsDatabaseKey.id);
  const workspaceId = context?.workspaceId;
  const draft = context && templatePreview(context.databaseDoc);
  // The server does not know a template's own draft database.
  const isOwnedDraft = !!draft && !draft.linked;
  // A linked grid in a template shows the real rows and records, but changes only its own copy of the columns.
  const isColumnCopy = !!draft?.linked;
  const enabled =
    mayKnow && !published && context && !context.dataSource && !isOwnedDraft && workspaceId && databaseId && userId;
  let store: PropertyStore | undefined;

  if (enabled) {
    const key = `${userId}:${workspaceId}:${databaseId}`;

    store = stores.get(key);
    if (!store) {
      store = new PropertyStore(workspaceId, databaseId, userId);
      stores.set(key, store);
    }
  }

  const state = useSyncExternalStore(store?.subscribe ?? noopSubscribe, store?.snapshot ?? noSnapshot, noSnapshot);
  const canEdit = !!store && !!state?.can_edit && !context?.readOnly;
  const owner = useRef({ store, database, canEdit, epoch: 0, active: true });

  if (owner.current.store !== store || owner.current.database !== database || owner.current.canEdit !== canEdit) {
    owner.current = { store, database, canEdit, epoch: owner.current.epoch + 1, active: owner.current.active };
  }

  useEffect(() => {
    owner.current.active = true;
    return () => { owner.current.active = false; };
  }, []);
  const epoch = owner.current.epoch;
  /** The menu that asked may be gone as soon as the user has `confirmed` the question. */
  const assertEditable = useCallback((confirmed = false) => {
    if ((!confirmed && !owner.current.active) || owner.current.epoch !== epoch || !owner.current.canEdit || !owner.current.store?.value?.can_edit) {
      throw new Error('Verification permissions or workspace changed; reopen the property editor');
    }
  }, [epoch]);

  const fields = database?.get(YjsDatabaseKey.fields);
  const subscribeFields = useCallback((notify: () => void) => {
    fields?.observeDeep(notify);
    return () => fields?.unobserveDeep(notify);
  }, [fields]);
  // A primitive snapshot also detects in-place generation rebinding.
  const schemaSnapshot = useCallback(() => Array.from(fields?.entries() ?? []).map(([id, field]) =>
    `${id}:${field.get(YjsDatabaseKey.type)}:${getVerificationPropertyId(field)}`
  ).join('|'), [fields]);

  useSyncExternalStore(subscribeFields, schemaSnapshot, schemaSnapshot);
  const nativeField = findVerificationField(database, state?.property?.id);
  const nativeFieldId = nativeField?.get(YjsDatabaseKey.id);
  const propertyId = getVerificationPropertyId(nativeField);
  const property = propertyId && state?.property?.id === propertyId ? state.property : undefined;
  const field = property ? nativeField : undefined;
  const fieldId = field?.get(YjsDatabaseKey.id);
  const viewId = context?.activeViewId ?? '';
  const settings = property ? state?.views?.[viewId] ?? emptySettings : emptySettings;
  const create = useCallback(async () => {
    assertEditable();
    if (!database || !store || isColumnCopy) throw new Error('Verification is not editable');
    const guard = { expectedFieldType: FieldType.Verification, expectedVerificationPropertyId: propertyId };

    if (nativeFieldId) assertFieldMutation(database.get(YjsDatabaseKey.fields)?.get(nativeFieldId), guard);
    else ensureVerificationFieldAvailable(database);
    // Cloud answers with the existing property, if there is one. The last known one can be deleted already.
    const created = await store.create();

    assertEditable();

    // Explicit retry connects the existing columns again and preserves their source metadata.
    if (nativeFieldId) {
      database.doc!.transact(() => {
        assertFieldMutation(database.get(YjsDatabaseKey.fields)?.get(nativeFieldId), guard);
        bindVerificationFields(database, created.id);
      }, 'verification.bind');
    } else {
      createNativeVerificationField(database, created.id);
    }
  }, [assertEditable, store, isColumnCopy, database, nativeFieldId, propertyId]);
  const readColumn = useCallback((id: string) => {
    const column = readVerificationColumn(database, id, store?.value?.property?.id);

    return column && isColumnCopy ? { ...column, keepsRecords: true } : column;
  }, [database, store, isColumnCopy]);
  /**
   * Deletes the records of a column that is about to be deleted or changed, unless they outlive it.
   * The user was asked about `column`: what it promised to keep is never deleted.
   */
  const releaseRecords = useCallback(async (column: VerificationColumn) => {
    assertEditable(true);
    if (!database || !store) throw new Error('Verification is not editable');
    assertFieldMutation(database.get(YjsDatabaseKey.fields)?.get(column.fieldId), {
      expectedFieldType: FieldType.Verification,
      expectedVerificationPropertyId: column.propertyId,
    });
    if (readColumn(column.fieldId)?.keepsRecords) return;
    if (column.keepsRecords) throw new Error('Verification property changed; reopen the property editor');
    if (column.propertyId) await store.remove(column.propertyId);
  }, [assertEditable, store, database, readColumn]);
  const remove = useCallback(async (column: VerificationColumn) => {
    if (!database) throw new Error('Verification is not editable');
    await releaseRecords(column);
    // From here only another binding may keep the column, not a dialog that was closed meanwhile.
    deleteNativeVerificationField(database, column);
  }, [releaseRecords, database]);
  const clear = useCallback(async (column: VerificationColumn) => {
    assertEditable();
    if (!database || !store || !property || property.id !== column.propertyId) {
      throw new Error('Verification is not editable');
    }

    assertFieldMutation(database.get(YjsDatabaseKey.fields)?.get(column.fieldId), {
      expectedFieldType: FieldType.Verification,
      expectedVerificationPropertyId: column.propertyId,
    });
    await store.clear(column.propertyId);
  }, [assertEditable, store, property, database]);
  const updateSettings = useCallback(
    async (patch: Partial<VerificationViewSettings>) => {
      assertEditable();
      if (!property || !store) return;
      await store.settings(viewId, { ...settings, ...patch }, property.id);
    },
    [assertEditable, store, viewId, settings, property]
  );

  return {
    state,
    property,
    field,
    nativeField,
    fieldId,
    nativeFieldId,
    databaseId,
    settings,
    store,
    viewId,
    updateSettings,
    create,
    readColumn,
    releaseRecords,
    remove,
    clear,
    assertEditable,
    readOnly: context?.readOnly,
    isColumnCopy,
  };
}

export function invalidateActiveVerificationProperties() {
  stores.forEach((store) => {
    if (store.listeners.size) void store.refreshAfterWrite().catch(() => undefined);
  });
}
