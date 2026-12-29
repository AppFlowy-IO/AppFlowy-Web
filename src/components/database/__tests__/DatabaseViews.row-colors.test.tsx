import { render, screen } from '@testing-library/react';

import { DatabaseContext, DatabaseContextState } from '@/application/database-yjs';
import { databaseDoc, VIEW_ID } from '@/application/database-yjs/__tests__/database-documents';
import { WidgetCompositionProvider } from '@/components/database/dashboard/WidgetCompositionProvider';
import DatabaseViews from '@/components/database/DatabaseViews';

import type { ReactNode } from 'react';

/** Stands in for a layout, and says whether its rows can ask for their colors. */
function MockLayout() {
  const { useContext } = jest.requireActual<typeof import('react')>('react');
  const { RowColorStoreContext } = jest.requireActual<
    typeof import('@/components/database/components/conditional-color/useRowColors')
  >('@/components/database/components/conditional-color/useRowColors');

  return <div data-has-colors={useContext(RowColorStoreContext) !== null} data-testid='layout' />;
}

jest.mock('@/components/database/grid', () => ({ Grid: () => <MockLayout /> }));
jest.mock('@/components/database/board', () => ({ Board: () => <MockLayout /> }));
jest.mock('@/components/database/fullcalendar', () => ({ Calendar: () => <MockLayout /> }));
jest.mock('@/components/database/chart', () => ({ Chart: () => null }));
jest.mock('@/components/database/form/FormBuilderView', () => ({ FormBuilderView: () => null }));
jest.mock('@/components/database/gallery', () => ({ __esModule: true, default: () => <MockLayout /> }));
jest.mock('@/components/database/list/List', () => ({ __esModule: true, default: () => <MockLayout /> }));
jest.mock('@/components/database/dashboard/WidgetHeader', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/database/components/tabs', () => ({ DatabaseTabs: () => null }));
jest.mock('src/components/database/components/conditions/DatabaseConditions', () => () => null);
jest.mock('@/components/database/grid/GridGroupingContext', () => ({
  GridGroupingProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
jest.mock('@/components/database/list/ListGroupingContext', () => ({
  ListGroupingProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  useSyncListGroupingMetadata: () => undefined,
}));
jest.mock('@/utils/runtime-config', () => ({ getConfigValue: (_key: string, fallback: string) => fallback }));

describe('the rows of a database', () => {
  it.each([
    ['grid', 0, false],
    ['board', 1, false],
    ['calendar', 2, false],
    ['list', 4, false],
    ['gallery', 5, false],
    ['grid in a dashboard', 0, true],
    ['board in a dashboard', 1, true],
  ])('can have colors in a %s', async (_, layout, isDashboardWidget) => {
    const context: DatabaseContextState = {
      databaseDoc: databaseDoc({ view: { layout } }),
      databasePageId: VIEW_ID,
      activeViewId: VIEW_ID,
      readOnly: false,
      rowMap: {},
      workspaceId: 'workspace',
      isDashboardWidget,
      isDocumentBlock: isDashboardWidget,
    };

    render(
      <WidgetCompositionProvider>
        <DatabaseContext.Provider value={context}>
          <DatabaseViews
            activeViewId={VIEW_ID}
            databasePageId={VIEW_ID}
            onChangeView={jest.fn()}
            visibleViewIds={[VIEW_ID]}
          />
        </DatabaseContext.Provider>
      </WidgetCompositionProvider>
    );
    expect((await screen.findByTestId('layout')).getAttribute('data-has-colors')).toBe('true');
  });
});
