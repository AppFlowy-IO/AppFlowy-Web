import * as Y from 'yjs';

import { readDeletedFlags } from '@/application/database-yjs/row-order-visibility';
import { YDatabase, YjsDatabaseKey } from '@/application/types';
import { Log } from '@/utils/log';

export interface RowPage {
  rowId: string;
  moveToTrash: () => Promise<void>;
  restore: () => Promise<void>;
}

const followers = new WeakMap<YDatabase, (pages: RowPage[]) => void>();

/**
 * Moves the pages of deleted rows to Trash, and takes them out again when Undo brings the rows
 * back.
 *
 * Undo and Redo only change the database, while a page is moved by a request to the server. A page
 * that stays in Trash after Undo is listed there although its row is in use, and an app that
 * doesn't look at the row deletes both when the Trash is emptied.
 */
export function moveRowPagesToTrash(database: YDatabase, pages: RowPage[]) {
  let follow = followers.get(database);

  if (!follow) {
    follow = followRows(database);
    followers.set(database, follow);
  }

  follow(pages);
}

function followRows(database: YDatabase) {
  /** `inTrash` is where the page was sent last. It is unknown for a row that is deleted once more. */
  const pages = new Map<string, RowPage & { inTrash?: boolean; isMoving?: boolean }>();

  const findMisplacedPage = (rowIds: string[]) => {
    const deletedFlags = readDeletedFlags(database, rowIds);

    for (const rowId of rowIds) {
      const page = pages.get(rowId);
      const isDeleted = deletedFlags.get(rowId);

      // The page of a row that is gone for good is no longer ours to move.
      if (page && !page.isMoving && isDeleted !== undefined && isDeleted !== page.inTrash) return { page, isDeleted };
    }
  };

  // One request at a time for a page. Undo or Redo may come while it runs, so look at the rows again after it.
  const movePages = async (rowIds: string[]) => {
    for (let next = findMisplacedPage(rowIds); next; next = findMisplacedPage(rowIds)) {
      const { page, isDeleted } = next;

      // Noted before the answer: a failed request may have arrived, and it is not sent twice.
      page.inTrash = isDeleted;
      page.isMoving = true;
      try {
        await (isDeleted ? page.moveToTrash() : page.restore());
      } catch (error) {
        Log.error('[row-page-trash] moving a row page failed', { rowId: page.rowId, toTrash: isDeleted, error });
      }

      page.isMoving = false;
    }
  };

  database.get(YjsDatabaseKey.views).observeDeep((_, transaction) => {
    if (transaction.origin instanceof Y.UndoManager) void movePages([...pages.keys()]);
  });

  return (deletedPages: RowPage[]) => {
    deletedPages.forEach((page) => {
      const known = pages.get(page.rowId);

      if (known) Object.assign(known, page, { inTrash: undefined });
      else pages.set(page.rowId, { ...page, inTrash: false });
    });
    void movePages(deletedPages.map(({ rowId }) => rowId));
  };
}
