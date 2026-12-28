import { createContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { TextPart } from '@/application/services/js-services/http/automation-api';
import { getWorkspaceGroups, searchMentions } from '@/application/services/js-services/http/workspace-api';
import { MentionTargetKind } from '@/application/types';
import { Input } from '@/components/ui/input';

import { type Item, ListError, Select } from './Select';
import { useSharedList } from './useSharedList';

export const RichActionContext = createContext({ workspace: '', rich: false, related: false });
type MentionPart = Extract<TextPart, { type: 'page' | 'group' | 'person' }>;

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
  const type = part.type;
  const id = part.type === 'page' ? part.view_id : part.type === 'group' ? part.group_id : part.user_id;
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
    if (type === 'group')
      return { items: (await getWorkspaceGroups(workspace)).groups.map((g) => ({ id: g.group_id, name: g.name })) };
    const include =
      type === 'person' ? [MentionTargetKind.Person] : [MentionTargetKind.Page, MentionTargetKind.Database];
    const result = await searchMentions(workspace, { query: asked, include, limit: 20 }, { signal });
    const choices = new Map<string, string>();

    for (const section of result.sections) {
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
  const options =
    id && !items.some((x) => x.id === id)
      ? [{ id, name: choices.find((x) => x.id === id)?.name || id }, ...items]
      : items;

  return (
    <>
      <Input aria-label={t('databaseAutomation.findMention')} value={query} onChange={(e) => setQuery(e.target.value)} />
      <Select
        label={t('databaseAutomation.value')}
        options={options}
        value={id}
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
