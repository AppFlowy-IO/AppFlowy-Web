import { t } from 'i18next';
import { useCallback, useMemo, useRef } from 'react';

import { FieldType } from '@/application/database-yjs/database.type';
import { isExternalFieldPending, readVerificationFieldSnapshot } from '@/application/database-yjs/external-fields';
import { useDatabaseFieldsVersion } from '@/application/database-yjs/hooks/useDatabaseFieldsVersion';
import type { DatabaseGrouping, Row } from '@/application/database-yjs/selector';
import { YjsDatabaseKey } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import { getErrorMessage } from '@/utils/errors';

import { useDatabaseVerification } from './database';
import { verificationStore } from './store';
import { VerificationGroupSettings, VerificationStatus } from './types';

export const verificationGroupStatuses: VerificationStatus[] = ['verified', 'expired', 'unverified'];
export const verificationGroupLabels: Record<string, string> = {
  verified: 'Verified', expired: 'Expired', unverified: 'Unverified',
};

/** A new row has no verification, so of these groups only one can take it. */
export function groupTakesNewRows(fieldType: FieldType | undefined, groupId: string) {
  return fieldType !== FieldType.Verification || groupId === 'unverified';
}

export function verificationGroupOrder(settings: VerificationGroupSettings) {
  return [...new Set([...(settings.order ?? []), ...verificationGroupStatuses])];
}

/** Cloud keeps the groups, so a choice can fail after the menu is closed. */
export function notifyGroupingFailed(error: unknown) {
  notify.error(getErrorMessage(error, t('grid.verification.updateFailed')));
}

export function useVerificationGroupActions() {
  const { settings, updateSettings, fieldId } = useDatabaseVerification();
  const active = Boolean(fieldId && settings.grouping);
  const update = useCallback((patch: Partial<VerificationGroupSettings>) => {
    if (!active) return;
    void updateSettings({ grouping: { ...settings.grouping, ...patch } }).catch(notifyGroupingFailed);
  }, [active, settings.grouping, updateSettings]);
  const setVisible = useCallback((ids: string[], visible: boolean) => {
    const hidden = new Set(settings.grouping?.hidden ?? []);

    ids.forEach((id) => {
      if (!verificationGroupStatuses.includes(id as VerificationStatus)) return;
      if (visible) hidden.delete(id as VerificationStatus);
      else hidden.add(id as VerificationStatus);
    });
    update({ hidden: [...hidden] });
  }, [settings.grouping, update]);

  return useMemo(() => ({ active, settings: settings.grouping, update, setVisible }), [active, settings.grouping, update, setVisible]);
}

/** Group authorized row snapshots; missing/error responses never mean Unverified. */
export function useVerificationGrouping(rows?: Row[]): DatabaseGrouping | undefined {
  const { settings, field, fieldId, nativeField, nativeFieldId, awaitingGroups, store } = useDatabaseVerification();
  const config = field ? settings.grouping : undefined;
  const revision = useDatabaseFieldsVersion(Boolean(config));
  const onScreen = useRef<{ field: typeof field; withoutRows: boolean }>();

  return useMemo(() => {
    void revision;
    if (awaitingGroups && nativeField) {
      return { isGrouped: true, rowOrders: undefined, fieldId: nativeFieldId, groupId: nativeFieldId,
        fieldType: FieldType.Verification, fieldName: nativeField.get(YjsDatabaseKey.name), field: nativeField,
        activeGroupIds: [], groups: [], visibleGroups: [], hideEmptyGroups: false, ready: false, unavailable: false };
    }

    if (!config || !field || !fieldId || !store) return undefined;
    const order = verificationGroupOrder(config);
    const buckets = new Map(order.map((id) => [id, [] as Row[]]));
    const statuses = verificationStore(store.workspaceId, store.userId);
    let known = 0;
    let pending = false;
    let failed = false;

    rows?.forEach((row) => {
      const snapshot = readVerificationFieldSnapshot(field, row.id);

      if (snapshot) {
        known++;
        buckets.get(snapshot.status)?.push(row);
      } else if (statuses.snapshot(row.id).error) failed = true;
      else pending ||= isExternalFieldPending(field, row.id);
    });
    // The server leaves out rows that it does not know or may not show. They must not hide the others,
    // and groups that are on screen stay there while a single row, such as a new one, is loading. It may
    // be the first row that they get.
    const isOnScreen = onScreen.current?.field === field && (known > 0 || onScreen.current.withoutRows);
    const ready = rows !== undefined && (!pending || isOnScreen);
    const unavailable = ready && !known && failed;

    if (ready) onScreen.current = { field, withoutRows: !known };
    const groups = order.map((id) => {
      const groupRows = buckets.get(id) ?? [];
      const hidden = config.hidden?.includes(id) ?? false;
      const automaticallyHidden = ready && Boolean(config.hide_empty) && !groupRows.length;

      return { id, label: verificationGroupLabels[id], rows: groupRows, isDefault: false,
        hidden, automaticallyHidden, visible: !hidden && !automaticallyHidden,
        collapsed: config.collapsed?.includes(id) ?? false };
    });

    return { isGrouped: true, rowOrders: ready ? rows : undefined, fieldId, groupId: fieldId,
      fieldType: FieldType.Verification, fieldName: field.get(YjsDatabaseKey.name), field,
      activeGroupIds: order, groups, visibleGroups: ready ? groups.filter((group) => group.visible) : [],
      hideEmptyGroups: Boolean(config.hide_empty), ready, unavailable };
  }, [awaitingGroups, config, fieldId, nativeField, nativeFieldId, rows, revision, field, store]);
}
