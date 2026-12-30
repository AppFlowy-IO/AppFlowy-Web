import { useContext, useMemo } from 'react';

import { getBreadcrumbVerificationTarget } from '@/application/page-verification/breadcrumb';
import { findAncestors } from '@/components/_shared/outline/utils';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';

/** Links and mentions keep the tab of a database, but the database itself is verified. */
export function useVerificationTarget(viewId?: string) {
  const outline = useContext(AppOutlineContext)?.outline;

  return useMemo(() => {
    const path = (viewId && findAncestors(outline ?? [], viewId)) || undefined;

    return getBreadcrumbVerificationTarget(path)?.view_id ?? viewId;
  }, [outline, viewId]);
}
