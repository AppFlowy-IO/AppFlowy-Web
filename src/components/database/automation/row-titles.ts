import { searchMentions } from '@/application/services/js-services/http/workspace-api';
import { MentionTargetKind } from '@/application/types';

import { validRowId } from './model';

// A history entry or pasted ID alone is never permission to display a row title.
export async function searchRowTitles(
  workspace: string,
  database: string,
  signal: AbortSignal,
  query: string,
  ids?: string[]
) {
  const response = await searchMentions(
    workspace,
    {
      query,
      include: [MentionTargetKind.DatabaseRow],
      filter: { database_ids: [database], ...(ids && { database_row_ids: ids }) },
      limit: ids?.length ?? 20,
    },
    { signal }
  );
  const items = new Map<string, string>();

  for (const section of response.sections) {
    for (const item of section.items) {
      const row = item.mention;

      if (
        item.can_access_context !== false &&
        (row.type === MentionTargetKind.DatabaseRow || row.type === 'databaseRow') &&
        row.database_id === database &&
        (!ids || ids.includes(row.row_id)) &&
        validRowId(row.row_id)
      )
        items.set(row.row_id, item.title);
    }
  }

  return items;
}
