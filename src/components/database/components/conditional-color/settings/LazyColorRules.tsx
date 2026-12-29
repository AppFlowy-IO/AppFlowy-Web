/** The pages of the color rules, whose code is loaded when somebody opens the settings of a view. */
import { lazy, ReactNode, Suspense } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { useTranslation } from 'react-i18next';

import { useDashboardCreationOnline } from '@/components/database/dashboard/hooks/useDashboardCreationOnline';
import { DropdownMenuLabel } from '@/components/ui/dropdown-menu';
import { Progress } from '@/components/ui/progress';

import { RuleHint } from './RuleHint';

let isLoaded = false;

async function loadPages() {
  const pages = await import('./ColorRulesPanel');

  isLoaded = true;
  return pages;
}

export const ColorRulesPanel = lazy(() => loadPages().then((pages) => ({ default: pages.ColorRulesPanel })));
export const ColorRulesSheetPages = lazy(() => loadPages().then((pages) => ({ default: pages.ColorRulesSheetPages })));

/** Loads the pages ahead of the click that opens them. */
export function preloadColorRules() {
  // The browser keeps a failed import until the page is reloaded, so nothing is tried without a connection.
  if (!navigator.onLine) return;
  // If it fails, the pages say so as soon as somebody opens them.
  loadPages().catch(() => undefined);
}

/** The pages in it, or why they are not there. A menu needs a `title`, while a sheet has its header. */
export function LazyColorRules({ title, children }: { title?: string; children: ReactNode }) {
  const { t } = useTranslation();
  const isOnline = useDashboardCreationOnline();
  const instead = (state: ReactNode) => (
    <div className={title ? 'p-2' : '-mx-2'}>
      {title ? <DropdownMenuLabel>{title}</DropdownMenuLabel> : null}
      {state}
    </div>
  );

  if (!isOnline && !isLoaded) {
    return instead(<RuleHint testId='color-rules-offline'>{t('dashboard.widget.offline')}</RuleHint>);
  }

  return (
    <ErrorBoundary fallback={instead(<RuleHint>{t('presentationErrors.general')}</RuleHint>)}>
      <Suspense
        fallback={instead(
          <div className='flex items-center justify-center py-4'>
            <Progress variant='primary' />
          </div>
        )}
      >
        {children}
      </Suspense>
    </ErrorBoundary>
  );
}
