import { createContext, useContext } from 'react';
import { useTranslation } from 'react-i18next';

import AFLoadingIndicator from '@/components/_shared/AFLoadingIndicator';
import { useDelayedFlag } from '@/components/database/dashboard/hooks/useWidgetViewSnapshot';

import type { ReactNode } from 'react';

export const RowSidePeekContext = createContext(false);

/** Only the body shows loading progress in a side peek. Cached notes usually
 * arrive during the opening animation, before the indicator is needed. */
export function RowPeekLoading({ fallback }: { fallback: ReactNode }) {
  const side = useContext(RowSidePeekContext);
  const visible = useDelayedFlag(side, 200);
  const { t } = useTranslation();

  if (!side) return <>{fallback}</>;

  return visible ? <AFLoadingIndicator label={t('loading')} className='min-h-[120px] justify-center' /> : null;
}
