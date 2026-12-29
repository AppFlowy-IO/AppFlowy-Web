/**
 * The mention search answers every view of a database, the hidden view of a dashboard widget
 * included. That view goes away with its widget, so a list names a tab of the database instead, as
 * the local index does (`answeredDatabaseViewId`).
 *
 * Limit: the answer does not say which views are hidden. The loaded pages do, without a request, so
 * a hidden view below the levels that the outline has loaded stays in the answer.
 */
import { MentionSearchResultItem, MentionSearchSection, MentionTargetKind, View } from '@/application/types';
import { getDatabaseIdFromExtra, isDashboardOwnedView, isDatabaseContainer } from '@/application/view-utils';
import { getOutlineIndex } from '@/components/app/hooks/resolveSidebarSelectedViewId';

import { answeredDatabaseViewId } from './mentionLocalIndex';
import { mentionItemNavKey } from './mentionUtils';

/**
 * What a list shows for `item`: the item itself, or for a hidden view its database, with a tab or
 * else with the page of the database, which opens it too. `undefined` for a hidden view that lies
 * in another page: the answer has its own name, which no list shows.
 */
function listedItem(
  item: MentionSearchResultItem,
  { parentById, viewById }: ReturnType<typeof getOutlineIndex>
): MentionSearchResultItem | undefined {
  const { mention } = item;

  if (mention.type !== MentionTargetKind.Database) return item;
  const viewId = mention.database_view_id || item.database_view_id;

  if (!viewId || !isDashboardOwnedView(viewById.get(viewId))) return item;
  const page = parentById.get(viewId);

  if (!isDatabaseContainer(page)) return undefined;
  const tabId = answeredDatabaseViewId(page, getDatabaseIdFromExtra(page));

  return {
    ...item,
    object_id: tabId ? item.object_id : page.view_id,
    database_view_id: tabId,
    mention: { ...mention, database_view_id: tabId },
  };
}

/** `sections` without hidden views, and with each database once. The same array when it has none. */
export function withoutWidgetViews(sections: MentionSearchSection[], outline: View[] | undefined) {
  if (!outline) return sections;
  const index = getOutlineIndex(outline);

  if (sections.every(({ items }) => items.every((item) => listedItem(item, index) === item))) return sections;

  return sections.map((section) => {
    const items = new Map<string, MentionSearchResultItem>();

    section.items.forEach((item) => {
      const listed = listedItem(item, index);
      const key = listed && mentionItemNavKey(listed);

      if (key && !items.has(key)) items.set(key, listed);
    });
    return { ...section, items: [...items.values()] };
  });
}
