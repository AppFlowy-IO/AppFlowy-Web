import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';

import { useDatabaseOptional, useDatabaseContextOptional } from '@/application/database-yjs/context';
import { FieldType } from '@/application/database-yjs/database.type';
import { templatePreview } from '@/application/database-yjs/template/draft-database';
import { ClientValidationError } from '@/application/errors/client-validation-error';
import { usePublishContext } from '@/application/publish';
import * as api from '@/application/services/js-services/http/page-verification-api';
import { YDatabase, YjsDatabaseKey } from '@/application/types';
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
  isVerificationField,
  readVerificationColumn,
  VerificationColumn,
} from './native';
import { isAccessError, POLL_MS, RETRY_MS, verificationStore } from './store';
import { VerificationGroupSettings, VerificationPropertyState, VerificationViewSettings } from './types';

export { isVerificationField };

const emptySettings: VerificationViewSettings = Object.freeze({});
const allGroups: VerificationGroupSettings = Object.freeze({});
const GROUPED_VIEWS_PREFIX = 'verification-grouped-views:';
/** A failed request is only reported after several tries, which is too long to hold back the rows. */
const MAX_WAIT_MS = 2_000;

/** Not empty when the view was grouped by a property that became Verification since then. */
function readGroupedPropertyId(database: YDatabase | undefined, viewId: string) {
  const group = database?.get(YjsDatabaseKey.views)?.get(viewId)?.get(YjsDatabaseKey.groups)?.toArray()[0];
  const fieldId = group?.get(YjsDatabaseKey.field_id);
  const field = fieldId ? database?.get(YjsDatabaseKey.fields)?.get(fieldId) : undefined;

  // A column that has another type again still knows the property.
  return isVerificationField(field) ? getVerificationPropertyId(field) : '';
}

/** The views that this browser last saw grouped by status. Nothing else about the property is kept. */
function readGroupedViews(key: string): string[] {
  try {
    const views: unknown = JSON.parse(localStorage.getItem(GROUPED_VIEWS_PREFIX + key) ?? '[]');

    return Array.isArray(views) ? views.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function writeGroupedViews(key: string, views: string[]) {
  try {
    if (views.length) localStorage.setItem(GROUPED_VIEWS_PREFIX + key, JSON.stringify(views));
    else localStorage.removeItem(GROUPED_VIEWS_PREFIX + key);
  } catch {
    // Without storage, the view shows its other grouping until Cloud has answered.
  }
}

/** Property metadata and claims are Cloud owned; native fields store only the generation binding. */
class PropertyStore {
  /** The answer of Cloud together with the choices on their way to it. */
  value?: VerificationPropertyState;
  private saved?: VerificationPropertyState;
  /** Settings of a view that Cloud has not kept yet. */
  private drafts = new Map<string, VerificationViewSettings>();
  private lastSave: Promise<unknown> = Promise.resolve();
  /** The person may not read the property, so nothing more is on its way. */
  denied = false;
  /** Cloud is slow or out of reach, so no view should wait for its answer any longer. */
  private gaveUp = false;
  private patience?: ReturnType<typeof setTimeout>;
  private groupedViews?: string[];
  listeners = new Set<() => void>();
  private timer?: ReturnType<typeof setInterval>;
  private retry?: ReturnType<typeof setTimeout>;
  private failures = 0;
  private loading?: Promise<void>;
  private revision = 0;
  constructor(readonly workspaceId: string, readonly databaseId: string, readonly userId: string) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (!this.timer) {
      void this.refreshAfterWrite().catch(() => undefined);
      this.timer = setInterval(() => void this.refresh().catch(() => undefined), POLL_MS);
      this.patience = setTimeout(this.stopWaiting, MAX_WAIT_MS);
    }

    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) {
        clearInterval(this.timer);
        clearTimeout(this.retry);
        clearTimeout(this.patience);
        this.timer = undefined;
        this.value = undefined;
        this.saved = undefined;
        this.denied = false;
        this.gaveUp = false;
        this.failures = 0;
        this.revision++;
      }
    };
  };
  snapshot = () => this.value;
  isLoading = () => !this.value && !this.denied;
  /**
   * A view that was grouped by status waits for its settings, because it would first show its other
   * grouping for a moment. All other views show their rows without waiting.
   */
  awaitsGroups = (viewId: string, hasGroupedColumn: boolean) => {
    if (!this.isLoading() || this.gaveUp) return false;
    this.groupedViews ??= readGroupedViews(this.key);
    return hasGroupedColumn || this.groupedViews.includes(viewId);
  };
  private stopWaiting = () => {
    if (this.value || this.gaveUp) return;
    this.gaveUp = true;
    this.listeners.forEach((listener) => listener());
  };
  private get key() {
    return `${this.userId}:${this.workspaceId}:${this.databaseId}`;
  }
  private rememberGroupedViews({ views: settings = {} }: VerificationPropertyState) {
    const views = Object.keys(settings).filter((id) => settings[id].grouping).sort();

    if (JSON.stringify(this.groupedViews) === JSON.stringify(views)) return;
    this.groupedViews = views;
    writeGroupedViews(this.key, views);
  }
  private show(saved: VerificationPropertyState | undefined) {
    const value = saved && { ...saved, views: { ...saved.views, ...Object.fromEntries(this.drafts) } };

    this.saved = saved;
    if (value) this.rememberGroupedViews(value);
    // A poll that brings nothing new must not regroup or recalculate the open views.
    if (JSON.stringify(this.value) === JSON.stringify(value)) return;
    this.value = value;
    this.listeners.forEach((listener) => listener());
  }
  refresh = () => {
    if (!this.listeners.size) return Promise.resolve();
    if (!this.loading) {
      const revision = this.revision;

      this.loading = api
        .getVerificationProperty(this.workspaceId, this.databaseId)
        .then((value) => {
          if (revision !== this.revision) return;
          this.denied = false;
          this.failures = 0;
          if (this.value?.property?.id !== value.property?.id) {
            verificationStore(this.workspaceId, this.userId).invalidateDatabase(this.databaseId, {
              deleted: !value.property,
              currentId: value.property?.id,
              isFirst: !this.value,
            });
          }

          this.show(value);
        })
        .catch((error) => {
          if (revision !== this.revision) return;
          if (isAccessError(error)) {
            verificationStore(this.workspaceId, this.userId).invalidateDatabase(this.databaseId);
            this.value = undefined;
            this.saved = undefined;
            this.denied = true;
            this.listeners.forEach((listener) => listener());
          } else {
            const wait = RETRY_MS * 2 ** this.failures++;

            clearTimeout(this.retry);
            // Asks again after 5, 10 and 20 seconds, then at the normal pace. An old server never answers.
            if (wait < POLL_MS) this.retry = setTimeout(() => void this.refresh().catch(() => undefined), wait);
            this.stopWaiting();
          }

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
    verificationStore(this.workspaceId, this.userId).invalidateDatabase(this.databaseId, { deleted: true });
    // Until the next answer nobody may bind a column to the deleted property.
    if (this.value?.property?.id === id) {
      this.drafts.clear();
      this.show({ ...this.value, property: null, views: {} });
    }

    void this.refreshAfterWrite().catch(() => undefined);
  }
  async clear(id: string) {
    await api.clearVerificationProperty(this.workspaceId, this.databaseId, id);
    verificationStore(this.workspaceId, this.userId).invalidateDatabase(this.databaseId);
  }
  /** Shows a choice at once. Cloud gets the choices one after the other, so that the last one counts. */
  async updateSettings(viewId: string, patch: Partial<VerificationViewSettings>, id: string) {
    const settings = { ...this.value?.views?.[viewId], ...patch };

    this.drafts.set(viewId, settings);
    this.show(this.saved);
    const save = this.lastSave.then(() =>
      api.setVerificationViewSettings(this.workspaceId, this.databaseId, id, viewId, settings)
    );

    this.lastSave = save.catch(() => undefined);
    try {
      await save;
      if (this.saved?.property?.id === id) {
        this.saved = { ...this.saved, views: { ...this.saved.views, [viewId]: settings } };
      }
    } finally {
      // An answer that is on its way may be older than this choice.
      this.revision++;
      if (this.drafts.get(viewId) === settings) this.drafts.delete(viewId);
      this.show(this.saved);
      void this.refreshAfterWrite().catch(() => undefined);
    }
  }
}
const stores = new Map<string, PropertyStore>();
const noopSubscribe = () => () => undefined;
const noSnapshot = () => undefined;
const notLoading = () => false;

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
  const loading = useSyncExternalStore(store?.subscribe ?? noopSubscribe, store?.isLoading ?? notLoading, notLoading);
  const viewId = context?.activeViewId ?? '';
  const groupedPropertyId = readGroupedPropertyId(database, viewId);
  const awaitsGroups = useCallback(
    () => store?.awaitsGroups(viewId, Boolean(groupedPropertyId)) ?? false,
    [store, viewId, groupedPropertyId]
  );
  const awaitingGroups = useSyncExternalStore(store?.subscribe ?? noopSubscribe, awaitsGroups, notLoading);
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
    // The question was about another column, database or right to edit.
    if (confirmed && owner.current.epoch !== epoch) throw new ClientValidationError('VERIFICATION_CHANGED');
    if ((!confirmed && !owner.current.active) || owner.current.epoch !== epoch || !owner.current.canEdit || !owner.current.store?.value?.can_edit) {
      throw new Error('Verification is not editable');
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
  const savedSettings = property ? state?.views?.[viewId] ?? emptySettings : emptySettings;
  const becameGrouped = !!property && !savedSettings.grouping && groupedPropertyId === property.id;
  const settings = useMemo(
    () => (becameGrouped ? { ...savedSettings, grouping: allGroups } : savedSettings),
    [becameGrouped, savedSettings]
  );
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
    const state = store?.value;
    const column = readVerificationColumn(database, id, state && (state.property?.id ?? ''));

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
    if (column.keepsRecords) throw new ClientValidationError('VERIFICATION_CHANGED');
    if (column.propertyId) await store.remove(column.propertyId);
  }, [assertEditable, store, database, readColumn]);
  const remove = useCallback(async (column: VerificationColumn) => {
    if (!database) throw new Error('Verification is not editable');
    await releaseRecords(column);
    // From here only another binding may keep the column, not a dialog that was closed meanwhile.
    deleteNativeVerificationField(database, column);
  }, [releaseRecords, database]);
  const clear = useCallback(async (column: VerificationColumn) => {
    assertEditable(true);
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
      await store.updateSettings(viewId, patch, property.id);
    },
    [assertEditable, store, viewId, property]
  );

  return {
    state,
    loading,
    awaitingGroups,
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
