import type { RowPeekOrder } from '@/components/database/row-peek/RowPeekOrder';

import type { MeetingGroup } from './meeting-query';
import type { MeetingRecord } from './meeting-source-rows';

// Keep the order the user opened, including search results and collapsed groups.
// Each move re-enters the normal source opener to check access and save edits.
export class MeetingPeekOrder implements RowPeekOrder {
  private readonly rows: MeetingRecord[] = [];

  constructor(
    groups: MeetingGroup[],
    folded: (groupId: string) => boolean,
    limit: number,
    private readonly open: (row: MeetingRecord) => void
  ) {
    for (const group of groups) {
      if (this.rows.length >= limit) break;
      if (!folded(group.id)) this.rows.push(...group.rows.slice(0, limit - this.rows.length));
    }
  }

  actions(rowId: string) {
    const index = this.rows.findIndex((row) => row.rowId === rowId);

    if (index < 0) return undefined;
    const previous = this.rows[index - 1];
    const next = this.rows[index + 1];

    return {
      previous: previous && (() => this.open(previous)),
      next: next && (() => this.open(next)),
    };
  }
}
