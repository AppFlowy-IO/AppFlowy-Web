import { useCallback, useState } from 'react';

interface WidgetView {
  databaseId: string;
  viewId: string;
}

/**
 * The view that a widget shows. The app can put another view into a widget by itself, for example when a copied page
 * gets its own views. This mounts the content again, and would throw away a comment that is not sent yet. So the other
 * view waits as long as the content holds the present one (`useHoldWidgetView`). In Edit mode people see at once what
 * they choose.
 */
export function useShownWidgetView({ databaseId, viewId }: WidgetView, editing: boolean) {
  const [shown, setShown] = useState<WidgetView>({ databaseId, viewId });
  const [holdCount, setHoldCount] = useState(0);
  const holdView = useCallback(() => {
    setHoldCount((count) => count + 1);
    return () => setHoldCount((count) => count - 1);
  }, []);
  const isCurrent = shown.databaseId === databaseId && shown.viewId === viewId;

  if (isCurrent || (holdCount > 0 && !editing)) return { shown, holdView };
  const next = { databaseId, viewId };

  setShown(next);
  return { shown: next, holdView };
}
