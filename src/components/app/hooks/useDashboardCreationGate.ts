import { useMobileContext } from '@/components/_shared/hooks/useMobileContext';

export interface DashboardCreationGate {
  /**
   * Whether a Dashboard view can be created here at all: the page is not a
   * mobile context (dashboards are view-only there, so none
   * is created). When `false` the entry point hides its Dashboard option.
   */
  available: boolean;
}

/**
 * Where a Dashboard view can be offered, in one place for every entry point:
 * the sidebar, tab bar, layout switcher and slash menu. The shared
 * `useDatabaseViewCreation` hook handles the Cloud plan and billing roles.
 */
export function useDashboardCreationGate(): DashboardCreationGate {
  return { available: !useMobileContext() };
}
