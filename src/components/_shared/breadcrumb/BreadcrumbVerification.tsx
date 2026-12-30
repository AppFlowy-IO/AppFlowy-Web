import { getBreadcrumbVerificationTarget, isLockedPage } from '@/application/page-verification/breadcrumb';
import { UIVariant, View } from '@/application/types';
import { isSpaceView } from '@/application/view-utils';
import { markInPath } from '@/components/_shared/breadcrumb/narrow-path';
import { PageVerificationControl } from '@/components/page-verification/PageVerificationControl';
import { VerificationMark } from '@/components/page-verification/VerificationMark';

/** The status of the open page, or of the database whose tab is open. It opens the details. */
export function BreadcrumbStatus({ crumbs, variant }: { crumbs: View[]; variant?: UIVariant }) {
  const page = getBreadcrumbVerificationTarget(crumbs);

  if (variant !== UIVariant.App || !page || isSpaceView(page)) return null;

  return <PageVerificationControl targetId={page.view_id} displayMode='status' readOnly={isLockedPage(crumbs)} />;
}

/** The status of a page above the open one, for the link to that page. A tab has none: its database has it. */
export function BreadcrumbMark({ crumbs, crumb, variant }: { crumbs: View[]; crumb: View; variant?: UIVariant }) {
  const path = crumbs.slice(0, crumbs.indexOf(crumb) + 1);

  if (variant !== UIVariant.App || isSpaceView(crumb) || crumb !== getBreadcrumbVerificationTarget(path)) return null;

  return <VerificationMark targetId={crumb.view_id} className={markInPath} />;
}
