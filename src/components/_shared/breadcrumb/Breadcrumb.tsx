import { memo, useMemo, useState } from 'react';

import { getBreadcrumbVerificationTarget } from '@/application/page-verification/breadcrumb';
import { UIVariant, View } from '@/application/types';
import { isDashboardOwnedView } from '@/application/view-utils';
import { ReactComponent as RightIcon } from '@/assets/icons/alt_arrow_right.svg';
import { ReactComponent as MoreIcon } from '@/assets/icons/more.svg';
import BreadcrumbItem from '@/components/_shared/breadcrumb/BreadcrumbItem';
import BreadcrumbMoreModal from '@/components/_shared/breadcrumb/BreadcrumbMoreModal';
import { BreadcrumbVerification } from '@/components/_shared/breadcrumb/BreadcrumbVerification';
import { Button } from '@/components/ui/button';
import { getPlatform } from '@/utils/platform';

export interface BreadcrumbProps {
  crumbs: View[];
  toView?: (viewId: string) => Promise<void>;
  variant?: UIVariant;
}

export function Breadcrumb({ crumbs: path, toView, variant }: BreadcrumbProps) {
  const [openMore, setOpenMore] = useState(false);
  const openPage = path[path.length - 1];
  // No list shows the view of a dashboard widget. When it is the open page itself, the
  // last crumb is its database, and that one stays a link.
  const crumbs = useMemo(() => path.filter((view) => !isDashboardOwnedView(view)), [path]);
  const renderCrumb = useMemo(() => {
    const verificationTarget = getBreadcrumbVerificationTarget(crumbs);
    const tailCount = getPlatform().isMobile && verificationTarget === crumbs[crumbs.length - 1] ? 1 : 2;
    const status = (crumb: View) => <BreadcrumbVerification crumbs={crumbs} crumb={crumb} variant={variant} />;

    if (crumbs.length > tailCount + 1) {
      const firstCrumb = crumbs[0];
      const lastCrumbs = crumbs.slice(-tailCount);

      return (
        <>
          {firstCrumb.extra?.is_hidden_space ? null : (
            <div className={'flex min-w-0 items-center gap-2 truncate text-text-primary'}>
              <BreadcrumbItem variant={variant} toView={toView} crumb={firstCrumb} disableClick={true} />
              {status(firstCrumb)}
              <RightIcon className={'h-5 w-5 shrink-0'} />
            </div>
          )}
          <div className={'flex min-w-0 shrink-0 items-center gap-2 truncate text-text-primary'}>
            <Button
              variant='ghost'
              size='icon-sm'
              className='focus-visible:ring-2 focus-visible:ring-border-theme-thick'
              aria-label='Show all breadcrumbs'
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
                <BreadcrumbItem
                  variant={variant}
                  toView={toView}
                  crumb={crumb}
                  disableClick={crumb === openPage}
                />
                {status(crumb)}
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
          <BreadcrumbItem toView={toView} crumb={crumb} disableClick={crumb === openPage} variant={variant} />
          {status(crumb)}
          {!isLast && <RightIcon className={'h-5 w-5 shrink-0'} />}
        </div>
      );
    });
  }, [crumbs, openPage, toView, variant, openMore]);

  return (
    <div
      data-testid='breadcrumb-navigation'
      className={'relative flex h-full w-full flex-1 items-center gap-2 overflow-hidden'}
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
