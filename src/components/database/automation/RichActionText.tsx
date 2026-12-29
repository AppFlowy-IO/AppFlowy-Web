import { createContext, useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useDatabaseContextOptional } from '@/application/database-yjs';
import type { TextPart } from '@/application/services/js-services/http/automation-api';
import { getWorkspaceGroups, searchMentions } from '@/application/services/js-services/http/workspace-api';
import { MentionTargetKind } from '@/application/types';
import { isDatabaseLayout, loadDatabaseDisplayView } from '@/application/view-utils';
import { AppOutlineReaderContext } from '@/components/app/contexts/AppOutlineContext';
import { useMentionableUsers } from '@/components/database/components/cell/person/useMentionableUsers';
import { withoutWidgetViews } from '@/components/editor/components/panels/mention-panel/mentionWidgetViews';
import { Input } from '@/components/ui/input';

import { type Item, ListError, Select } from './Select';
import { useSharedList } from './useSharedList';

/** `deleted`: the automation starts when a row is deleted, so its actions have no row to read. */
export const RichActionContext = createContext<{
  workspace: string;
  rich: boolean;
  related: boolean;
  deleted?: boolean;
}>({ workspace: '', rich: false, related: false });
type MentionPart = Extract<TextPart, { type: 'page' | 'group' | 'person' }>;

const mentionId = (part: MentionPart) =>
  part.type === 'page' ? part.view_id : part.type === 'group' ? part.group_id : part.user_id;

async function readGroups(workspace: string) {
  return { items: (await getWorkspaceGroups(workspace)).groups.map((g) => ({ id: g.group_id, name: g.name })) };
}

/** A search lists only some people and pages. This finds the name of the chosen one wherever it stands. */
function useMentionName(workspace: string, part: MentionPart) {
  const { t } = useTranslation();
  const { users, loading, fetchUsers } = useMentionableUsers();
  const loadViewMeta = useDatabaseContextOptional()?.loadViewMeta;
  const type = part.type;
  const id = mentionId(part);
  const list = useSharedList<Item>(
    type === 'group'
      ? [type, workspace, '']
      : type === 'page' && id && loadViewMeta
      ? ['view', workspace, id]
      : undefined,
    async () => {
      if (type === 'group') return readGroups(workspace);
      const view = await loadViewMeta!(id);
      // A database is called like its page, as in the search.
      const page = view && isDatabaseLayout(view.layout) ? await loadDatabaseDisplayView(id, loadViewMeta!) : view;

      return { items: page ? [{ id, name: page.name || t('menuAppHeader.defaultNewPageName') }] : [] };
    }
  );

  useEffect(() => {
    if (type === 'person') void fetchUsers();
  }, [type, fetchUsers]);
  if (type !== 'person') return { name: list.items?.find((item) => item.id === id)?.name, loading: list.loading };
  const user = users.find((user) => user.person_id === id);

  return { name: user?.name || user?.email, loading };
}

export function MentionName({ workspace, part, kind }: { workspace: string; part: MentionPart; kind: string }) {
  return <>@{useMentionName(workspace, part).name || kind}</>;
}

export function MentionChoice({
  workspace,
  part,
  change,
}: {
  workspace: string;
  part: MentionPart;
  change: (part: MentionPart) => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const readOutline = useContext(AppOutlineReaderContext);
  const chosen = useMentionName(workspace, part);
  const type = part.type;
  const id = mentionId(part);
  const lookup = type === 'group' ? '' : query.trim();
  const [asked, ask] = useState(lookup);

  useEffect(() => {
    const timer = setTimeout(() => ask(lookup), 200);

    return () => clearTimeout(timer);
  }, [lookup]);
  const {
    items: choices = [],
    failed,
    next,
  } = useSharedList<Item>([type, workspace, asked], async (signal) => {
    if (type === 'group') return readGroups(workspace);
    const include =
      type === 'person' ? [MentionTargetKind.Person] : [MentionTargetKind.Page, MentionTargetKind.Database];
    const result = await searchMentions(workspace, { query: asked, include, limit: 20 }, { signal });
    const choices = new Map<string, string>();

    for (const section of withoutWidgetViews(result.sections, readOutline?.())) {
      for (const item of section.items) {
        const m = item.mention;

        if (!include.some((kind) => kind === m.type)) continue;
        const id =
          m.type === MentionTargetKind.Person
            ? m.person_id
            : m.type === MentionTargetKind.Page
            ? m.page_id
            : m.type === MentionTargetKind.Database
            ? m.database_view_id
            : undefined;

        if (id) choices.set(id, item.title);
      }
    }

    return { items: Array.from(choices, ([id, name]) => ({ id, name })) };
  });
  const items =
    type === 'group'
      ? choices.filter((c) => c.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
      : choices;
  const options = chosen.name && !items.some((x) => x.id === id) ? [{ id, name: chosen.name }, ...items] : items;

  return (
    <>
      <Input aria-label={t('databaseAutomation.findMention')} value={query} onChange={(e) => setQuery(e.target.value)} />
      <Select
        label={t('databaseAutomation.value')}
        options={options}
        value={id}
        loading={chosen.loading}
        change={([value]) => {
          if (type === 'page') change({ type, view_id: value });
          else if (type === 'group') change({ type, group_id: value });
          else change({ type, user_id: value });
        }}
      />
      {failed && <ListError retry={next} />}
    </>
  );
}
