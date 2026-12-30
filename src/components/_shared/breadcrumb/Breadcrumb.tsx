import { memo, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { getBreadcrumbVerificationTarget } from '@/application/page-verification/breadcrumb';
import { UIVariant, View } from '@/application/types';
import { isDashboardOwnedView } from '@/application/view-utils';
import { ReactComponent as RightIcon } from '@/assets/icons/alt_arrow_right.svg';
import { ReactComponent as MoreIcon } from '@/assets/icons/more.svg';
import BreadcrumbItem from '@/components/_shared/breadcrumb/BreadcrumbItem';
import BreadcrumbMoreModal from '@/components/_shared/breadcrumb/BreadcrumbMoreModal';
import { BreadcrumbMark, BreadcrumbStatus } from '@/components/_shared/breadcrumb/BreadcrumbVerification';
import { pathContainer } from '@/components/_shared/breadcrumb/narrow-path';
import { useMobileContext } from '@/components/_shared/hooks/useMobileContext';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { getPlatform } from '@/utils/platform';

export interface BreadcrumbProps {
  crumbs: View[];
  toView?: (viewId: string) => Promise<void>;
  variant?: UIVariant;
}

export function Breadcrumb({ crumbs: path, toView, variant }: BreadcrumbProps) {
  const { t } = useTranslation();
  const [openMore, setOpenMore] = useState(false);
  const inPhoneLayout = useMobileContext();
  const openPage = path[path.length - 1];
  // No list shows the view of a dashboard widget. When it is the open page itself, the
  // last crumb is its database, and that one stays a link.
  const crumbs = useMemo(() => path.filter((view) => !isDashboardOwnedView(view)), [path]);
  const renderCrumb = useMemo(() => {
    const tailCount = getPlatform().isMobile ? 1 : 2;
    const verifiedPage = getBreadcrumbVerificationTarget(crumbs);
    const renderItem = (crumb: View, disableClick: boolean) => (
      <>
        <BreadcrumbItem crumb={crumb} toView={toView} variant={variant} disableClick={disableClick}>
          {crumb !== verifiedPage && <BreadcrumbMark crumbs={crumbs} crumb={crumb} variant={variant} />}
        </BreadcrumbItem>
        {/* The bar of a phone has no room for it: there it stands below the title. */}
        {crumb === verifiedPage && !inPhoneLayout && <BreadcrumbStatus crumbs={crumbs} variant={variant} />}
      </>
    );

    if (crumbs.length > tailCount + 1) {
      const firstCrumb = crumbs[0];
      const lastCrumbs = crumbs.slice(-tailCount);

      return (
        <>
          {firstCrumb.extra?.is_hidden_space ? null : (
            <div className={'flex min-w-0 items-center gap-2 truncate text-text-primary'}>
              {renderItem(firstCrumb, true)}
              <RightIcon className={'h-5 w-5 shrink-0'} />
            </div>
          )}
          <div className={'flex min-w-0 shrink-0 items-center gap-2 truncate text-text-primary'}>
            <Button
              variant='ghost'
              size='icon-sm'
              className='focus-visible:ring-2 focus-visible:ring-border-theme-thick'
              aria-label={t('breadcrumbs.label')}
              aria-haspopup='dialog'
              aria-expanded={openMore}
              onClick={() => {
                setOpenMore(true);
              }}
            >
              <MoreIcon className={'h-5 w-5 shrink-0'} />
            </Button>

            <RightIcon className={'h-5 w-5 shrink-0'} />
          </div>
          {lastCrumbs.map((crumb, index) => {
            const key = `${crumb.view_id}-${index}`;

            return (
              <div className={'flex min-w-0 items-center gap-2 truncate text-text-primary'} key={key}>
                {renderItem(crumb, crumb === openPage)}
                {index === lastCrumbs.length - 1 ? null : <RightIcon className={'h-5 w-5 shrink-0'} />}
              </div>
            );
          })}
        </>
      );
    }

    return crumbs?.map((crumb, index) => {
      const isLast = index === crumbs.length - 1;
      const key = `${crumb.view_id}-${index}`;

      if (crumb.extra?.is_hidden_space) {
        return null;
      }

      return (
        <div
          className={`${isLast ? 'text-text-primary' : 'text-text-secondary'} flex min-w-0 items-center gap-2 truncate`}
          key={key}
        >
          {renderItem(crumb, crumb === openPage)}
          {!isLast && <RightIcon className={'h-5 w-5 shrink-0'} />}
        </div>
      );
    });
  }, [crumbs, inPhoneLayout, openPage, toView, variant, openMore, t]);

  return (
    <div
      data-testid='breadcrumb-navigation'
      className={cn('relative flex h-full w-full flex-1 items-center gap-2 overflow-hidden', pathContainer)}
    >
      {renderCrumb}
      <BreadcrumbMoreModal
        open={openMore}
        onClose={() => setOpenMore(false)}
        crumbs={crumbs}
        openPage={openPage}
        toView={toView}
        variant={variant}
      />
    </div>
  );
}

export default memo(Breadcrumb);
