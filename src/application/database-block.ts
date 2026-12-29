import { BlockType, ViewLayout } from '@/application/types';

export const DATABASE_BLOCK_TYPES = [
  BlockType.GridBlock,
  BlockType.BoardBlock,
  BlockType.CalendarBlock,
  BlockType.ListBlock,
  BlockType.ChartBlock,
  BlockType.DatabaseGalleryBlock,
  BlockType.FeedBlock,
  BlockType.TimelineBlock,
  BlockType.DashboardBlock,
] as const;

export type DatabaseBlockType = (typeof DATABASE_BLOCK_TYPES)[number];

const DATABASE_BLOCK_TYPE_SET: ReadonlySet<string> = new Set(DATABASE_BLOCK_TYPES);

export function isDatabaseBlockType(type: unknown): type is DatabaseBlockType {
  return typeof type === 'string' && DATABASE_BLOCK_TYPE_SET.has(type);
}

export function getDatabaseLayoutFromBlockType(type: unknown): ViewLayout | undefined {
  switch (type) {
    case BlockType.GridBlock:
      return ViewLayout.Grid;
    case BlockType.BoardBlock:
      return ViewLayout.Board;
    case BlockType.CalendarBlock:
      return ViewLayout.Calendar;
    case BlockType.ListBlock:
      return ViewLayout.List;
    case BlockType.ChartBlock:
      return ViewLayout.Chart;
    case BlockType.DatabaseGalleryBlock:
      return ViewLayout.Gallery;
    case BlockType.FeedBlock:
      return ViewLayout.Feed;
    case BlockType.TimelineBlock:
      return ViewLayout.Timeline;
    case BlockType.DashboardBlock:
      return ViewLayout.Dashboard;
    default:
      return undefined;
  }
}

/** A cancelled copy must unwind prepared state without showing a creation error. */
export class DatabaseCopyCancelled extends Error {}
