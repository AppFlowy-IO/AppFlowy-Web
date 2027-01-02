import { Fragment, memo, useMemo, useState } from 'react';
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
  const crumbs = useMemo(
    () => path.filter((view) => !view.extra?.is_hidden_space && !isDashboardOwnedView(view)),
    [path]
  );
  const renderCrumb = useMemo(() => {
    const tailCount = getPlatform().isMobile ? 1 : 2;
    const verifiedPage = getBreadcrumbVerificationTarget(crumbs);
    const longPath = crumbs.length > tailCount + 1;

    // Reserve room for short parents beside a long chat title. Cap longer names so
    // the current page still fits when the path has two visible ancestors.
    const ancestorWidth = crumbs.length === 2 ? 'max-w-[40cqw]' : 'max-w-[22cqw]';

    // Comments and other side panels can leave very little of a wide window for the path.
    // Keep the current page inline while it fits, then leave the whole path in the dialog.
    const hideAncestor = '[@container_path_(max-width:319px)]:hidden';
    const hideCurrent = crumbs.length > 1 && '[@container_path_(max-width:119px)]:hidden';
    const items = crumbs.map((crumb, index) => {
      if (longPath && index > 0 && index < crumbs.length - tailCount) return null;
      const isLast = index === crumbs.length - 1;

      return (
        <Fragment key={crumb.view_id}>
          <div
            className={cn(
              'flex min-w-0 items-center',
              longPath || isLast ? 'text-text-primary' : 'text-text-secondary',
              isLast ? hideCurrent : ['shrink-0', ancestorWidth, hideAncestor]
            )}
          >
            <BreadcrumbItem crumb={crumb} toView={toView} variant={variant} disableClick={crumb === openPage}>
              {crumb !== verifiedPage && <BreadcrumbMark crumbs={crumbs} crumb={crumb} variant={variant} />}
            </BreadcrumbItem>
          </div>
          {/* A tab's verification belongs to its database and stays available when the parent name folds away. */}
          {crumb === verifiedPage && !inPhoneLayout && <BreadcrumbStatus crumbs={crumbs} variant={variant} />}
          {!isLast && <RightIcon className={cn('h-5 w-5 shrink-0', hideAncestor)} />}
        </Fragment>
      );
    });

    return (
      <>
        {items[0]}
        {crumbs.length > 1 && (
          <div
            className={cn(
              'shrink-0 items-center gap-2 text-text-primary',
              longPath ? 'flex' : 'hidden [@container_path_(max-width:319px)]:flex'
            )}
          >
            <Button
              variant='ghost'
              size='icon-sm'
              className='focus-visible:ring-2 focus-visible:ring-border-theme-thick'
              aria-label={t('breadcrumbs.label')}
              aria-haspopup='dialog'
              aria-expanded={openMore}
              onClick={() => setOpenMore(true)}
            >
              <MoreIcon className={'h-5 w-5 shrink-0'} />
            </Button>
            <RightIcon className={cn('h-5 w-5 shrink-0', hideCurrent)} />
          </div>
        )}
        {items.slice(1)}
      </>
    );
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
