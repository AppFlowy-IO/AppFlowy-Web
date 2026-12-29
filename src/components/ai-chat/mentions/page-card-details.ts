/**
 * What the card of a mentioned page works out from what the reader's outline already says.
 * Nothing here asks for anything, and nothing here depends on React.
 */
import { ViewLayout } from '@/application/types';

/** How many places of a page's path its card names. */
export const MAX_PATH_CRUMBS = 3;

/**
 * The path a card shows for a page, from the names of the pages above it, the topmost first.
 * A longer path keeps its two ends, which say the most: the space, and the page's own parent.
 */
export function pathCrumbs(names: readonly string[]): string[] {
  if (names.length <= MAX_PATH_CRUMBS) return [...names];
  return [names[0], '…', names[names.length - 1]];
}

const LAYOUT_NAMES = {
  [ViewLayout.Document]: 'document.menuName',
  [ViewLayout.Grid]: 'grid.menuName',
  [ViewLayout.Board]: 'board.menuName',
  [ViewLayout.Calendar]: 'calendar.menuName',
  [ViewLayout.AIChat]: 'chat.newChat',
  [ViewLayout.Chart]: 'chart.menuName',
  [ViewLayout.List]: 'list.menuName',
  [ViewLayout.Gallery]: 'gallery.menuName',
  [ViewLayout.Feed]: 'feed.menuName',
  [ViewLayout.Form]: 'form.menuName',
  [ViewLayout.Timeline]: 'timeline.menuName',
  [ViewLayout.Dashboard]: 'dashboard.menuName',
} as const satisfies Record<ViewLayout, string>;

export type PageLayoutName = (typeof LAYOUT_NAMES)[ViewLayout];

/**
 * The translation key of what kind of page a layout is: Document, Grid, Board, Calendar and so on.
 * `undefined` for a layout this client does not know, which a newer client may have saved.
 */
export function pageLayoutName(layout: ViewLayout): PageLayoutName | undefined {
  const names: Partial<Record<ViewLayout, PageLayoutName>> = LAYOUT_NAMES;

  return names[layout];
}
