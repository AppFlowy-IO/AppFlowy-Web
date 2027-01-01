import { createContext, type ReactNode } from 'react';

import { AppendBreadcrumb, CollabObjectPermission, View } from '@/application/types';

export type PagePreviewOptions =
  | { placement: 'side'; rowId?: string; rowPeek?: false }
  | { placement: 'side'; rowId: string; rowPeek: true };

// The app owns the preview's permissions. Grid owns its resizable panel inside the workspace layout.
export const RowPeekPreviewContext = createContext<ReactNode>(null);

export const PAGE_PREVIEW_WIDTH = 'min(600px, 48vw)';

/**
 * Navigation state context — changes on every page navigation.
 *
 * **Provider:** `AppBusinessLayer`
 *
 * **Change frequency:** HIGH — updates whenever the user navigates to a
 * different view or opens/closes a page modal.
 *
 * Holds the currently active view ID, breadcrumb trail, view error states,
 * and the page-modal machinery.
 *
 * **Hooks:**
 * - `useAppViewId()` — current route view ID
 * - `useAppRendered()` — whether the current view has finished rendering
 * - `useOnRendered()` — callback to mark rendering complete
 * - `useAppendBreadcrumb()` — push a view onto the breadcrumb trail
 * - `useBreadcrumb()` — the breadcrumb trail (optional, no throw)
 * - `useViewErrorStatus()` — memoized `{ notFound, deleted }`
 * - `useOpenPageModal()` — open a view in a modal overlay
 * - `useOpenModalViewId()` — the view ID currently shown in the modal
 * - `useViewObjectPermission()` — canonical permission for an active view
 */
export interface AppNavigationContextType {
  /** The view ID from the current route (e.g. `/app/:workspaceId/:viewId`). */
  viewId?: string;
  /** Ordered breadcrumb trail of ancestor views. */
  breadcrumbs?: View[];
  /** Push a view onto the breadcrumb trail. */
  appendBreadcrumb?: AppendBreadcrumb;
  /** Whether the current view's main content has finished rendering. */
  rendered?: boolean;
  /** Callback for the view component to signal that rendering is complete. */
  onRendered?: () => void;
  /** True when the requested view was not found (404). */
  notFound?: boolean;
  /** True when the current user has no read access to the requested view. */
  viewNoAccess?: boolean;
  /** Canonical object permissions for the currently rendered route and modal. */
  objectPermissions?: Readonly<Record<string, CollabObjectPermission>>;
  /** True when the requested view exists but has been soft-deleted. */
  viewHasBeenDeleted?: boolean;
  /** The view ID currently displayed in the page modal overlay, if any. */
  openPageModalViewId?: string;
  pagePreviewOptions?: PagePreviewOptions;
  /**
   * Report the folder view actually mounted by a page modal. Database
   * containers render a child view with a separate permission target.
   */
  setOpenPageModalEffectiveViewId?: (modalViewId: string, effectiveViewId?: string) => void;
  /** Open a view in the page modal overlay. */
  openPageModal?: (viewId: string, options?: PagePreviewOptions) => void;
  /** Close the page modal before navigating to a workspace-level destination. */
  closePageModal?: () => void;
}

export const AppNavigationContext = createContext<AppNavigationContextType | null>(null);

// A cached page (including its nested row documents) renders read-only while
// its host checks access. That temporary state is not an access revocation.
export const ViewPermissionPendingContext = createContext(false);
