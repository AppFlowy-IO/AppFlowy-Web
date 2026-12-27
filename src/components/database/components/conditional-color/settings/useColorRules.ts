import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { colorSettingsStore, ShownSettings } from '@/application/database-yjs/conditional-color/settings-store';
import { useDatabaseContext } from '@/application/database-yjs/context';
import type { ColorSettingsEdit } from '@/application/services/js-services/http/conditional-color-api';
import { useDashboardCreationOnline } from '@/components/database/dashboard/hooks/useDashboardCreationOnline';

import { fillTemplate } from './rule-texts';

export interface ColorRules extends ShownSettings {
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
  const { databaseDoc, activeViewId, readOnly, loadView, getViewIdFromDatabaseId } = useDatabaseContext();
  const loaders = useMemo(() => ({ loadView, getViewIdFromDatabaseId }), [loadView, getViewIdFromDatabaseId]);
  const store = useMemo(() => colorSettingsStore(databaseDoc, activeViewId), [databaseDoc, activeViewId]);
  const settings = useSyncExternalStore(store.subscribe, store.getSettings, store.getSettings);
  const isOnline = useDashboardCreationOnline();
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => (isOpen ? store.open(loaders) : undefined), [isOpen, store, loaders]);

  const edit = useCallback(
    async (next: ColorSettingsEdit) => {
      const { added, message } = await store.edit(next, loaders);

      // Also after the settings were closed: then nothing else says it.
      if (message) toast.error(fillTemplate(message, t));
      return added;
    },
    [store, loaders, t]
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
    () => ({ ...settings, isOnline, canEdit, announcement, edit, move }),
    [settings, isOnline, canEdit, announcement, edit, move]
  );
}
