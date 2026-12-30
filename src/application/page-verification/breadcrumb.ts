import { View } from '@/application/types';
import { isDatabaseContainer, isDatabaseLayout } from '@/application/view-utils';
import { getPlatform } from '@/utils/platform';

/** A database tab belongs to the container whose title and verification the header shows. */
export function getBreadcrumbVerificationTarget(crumbs: View[] = []): View | undefined {
  const current = crumbs[crumbs.length - 1];
  const parent = crumbs[crumbs.length - 2];

  if (current && isDatabaseLayout(current.layout) && isDatabaseContainer(parent)) {
    return parent;
  }

  return current;
}

/** Nobody can change a locked page. A tab and a row belong to their database, which can be locked as a whole. */
export function isLockedPage(crumbs: View[] = []): boolean {
  const current = crumbs[crumbs.length - 1];
  const parent = crumbs[crumbs.length - 2];

  return !!current?.is_locked || (!!parent && isDatabaseLayout(parent.layout) && isLockedPage(crumbs.slice(0, -1)));
}

/**
 * Whether the header of a page only shows its verification. The browser of a phone shows every page read-only,
 * but the verification of the open one can be changed there, too: the reminder e-mail leads to it.
 */
export function isVerificationReadOnly(crumbs: View[] | undefined, targetId: string | undefined, readOnly: boolean) {
  const isOpenPage = !!targetId && getBreadcrumbVerificationTarget(crumbs)?.view_id === targetId;

  return isOpenPage && getPlatform().isMobile ? isLockedPage(crumbs) : readOnly;
}
