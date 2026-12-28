import { useState } from 'react';

interface WidgetView {
  databaseId: string;
  viewId: string;
}

/**
 * The view that a widget shows. The app can put another view into a widget by itself, for example when a copied page
 * gets its own views. This mounts the content again and would close a row that somebody has open, with a comment that
 * is not sent yet. So the other view waits until the row is closed. In Edit mode people see at once what they choose.
 */
export function useShownWidgetView({ databaseId, viewId }: WidgetView, editing: boolean) {
  const [shown, setShown] = useState<WidgetView>({ databaseId, viewId });
  const [isRowOpen, setRowOpen] = useState(false);
  const isCurrent = shown.databaseId === databaseId && shown.viewId === viewId;

  if (isCurrent || (isRowOpen && !editing)) return { shown, setRowOpen };
  const next = { databaseId, viewId };

  setShown(next);
  return { shown: next, setRowOpen };
}
