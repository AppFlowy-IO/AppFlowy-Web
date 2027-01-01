import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { colorSettingsStore, ShownSettings } from '@/application/database-yjs/conditional-color/settings-store';
import { useDatabaseContext } from '@/application/database-yjs/context';
import type { ColorSettingsEdit } from '@/application/services/js-services/http/conditional-color-api';
import { useDashboardCreationOnline } from '@/components/database/dashboard/hooks/useDashboardCreationOnline';

import { findCondition } from './conditions';
import { fillTemplate } from './rule-texts';
import { useColorGroupAccess, ColorGroupAccess } from './useColorGroupAccess';

export interface ColorRules extends ShownSettings {
  groupAccess: ColorGroupAccess;
  refreshAccess: () => void;
  isOnline: boolean;
  /** False while nothing can be stored. */
  canEdit: boolean;
  /** For screen readers: where a rule went. */
  announcement: string;
  /** Does an edit, and tells the id of the rule that it added. */
  edit: (edit: ColorSettingsEdit) => Promise<string | undefined>;
  /** Moves a rule by some places: up if `distance` is negative. */
  move: (ruleId: string, distance: number) => void;
}

/** The color rules of the view, and what the settings do with them. They are kept up to date while `isOpen`. */
export function useColorRules(isOpen = true): ColorRules {
  const { t } = useTranslation();
  const { databaseDoc, activeViewId, workspaceId, readOnly, loadView, getViewIdFromDatabaseId } = useDatabaseContext();
  const loaders = useMemo(() => ({ loadView, getViewIdFromDatabaseId }), [loadView, getViewIdFromDatabaseId]);
  const store = useMemo(() => colorSettingsStore(databaseDoc, activeViewId), [databaseDoc, activeViewId]);
  const settings = useSyncExternalStore(store.subscribe, store.getSettings, store.getSettings);
  const isOnline = useDashboardCreationOnline();
  const { access: groupAccess, refresh: refreshAccess } = useColorGroupAccess(isOpen && isOnline && !readOnly);
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => (isOpen ? store.open(loaders) : undefined), [isOpen, store, loaders]);

  const edit = useCallback(
    async (next: ColorSettingsEdit) => {
      if (readOnly) return;
      const rule = 'id' in next ? store.getSettings().rules.find(({ id }) => id === next.id) : undefined;

      // Unmounting a text input flushes its draft, even when a peer removed
      // that predicate. A promoted single rule has no child node to edit.
      if ('node_id' in next && next.node_id && !findCondition(rule?.conditions, next.node_id)) return;
      const grouped =
        next.type === 'add_condition' ||
        next.type === 'set_operator' ||
        next.type === 'remove_condition' ||
        next.type === 'set_target_field' ||
        (next.type !== 'move' && next.type !== 'delete' && !!rule?.conditions);

      if (grouped && groupAccess !== 'allowed') return;
      // A queued edit may run after a preceding edit turns this rule into a group.
      const { added, message, planDenied } = await store.edit(next, loaders, workspaceId);

      if (planDenied) refreshAccess();

      // Also after the settings were closed: then nothing else says it.
      if (message) toast.error(fillTemplate(message, t));
      return added;
    },
    [store, loaders, t, readOnly, groupAccess, workspaceId, refreshAccess]
  );

  const move = useCallback(
    (ruleId: string, distance: number) => {
      const ids = store.getSettings().rules.map(({ id }) => id);
      const place = ids.indexOf(ruleId) + distance;
      const others = ids.filter((id) => id !== ruleId);

      if (!ids.includes(ruleId) || distance === 0 || place < 0 || place >= ids.length) return;
      void edit({ type: 'move', id: ruleId, before: others[place] ?? null });
      setAnnouncement(t('grid.conditionalColor.movedTo', { position: place + 1, count: ids.length }));
    },
    [store, edit, t]
  );

  // The sheet of a narrow window stays open when somebody locks the page.
  const canEdit = !readOnly && isOnline;

  return useMemo(
    () => ({ ...settings, groupAccess, refreshAccess, isOnline, canEdit, announcement, edit, move }),
    [settings, groupAccess, refreshAccess, isOnline, canEdit, announcement, edit, move]
  );
}
