import { useDatabaseContext, useDatabaseView, useFiltersSelector, useSortsSelector } from '@/application/database-yjs';
import { YjsDatabaseKey } from '@/application/types';
import { useConditionsContext } from '@/components/database/components/conditions/context';

import { DatabaseConditionsBar } from './DatabaseConditionsBar';

import { Filters } from 'src/components/database/components/filters/Filters';
import { Sorts } from 'src/components/database/components/sorts/Sorts';

export function DatabaseConditions() {
  const conditionsContext = useConditionsContext();
  const expanded = conditionsContext?.expanded ?? false;
  const sorts = useSortsSelector();
  const filters = useFiltersSelector();
  const view = useDatabaseView();
  const { paddingStart, paddingEnd } = useDatabaseContext();
  const layout = Number(view?.get(YjsDatabaseKey.layout));

  return (
    <DatabaseConditionsBar
      expanded={expanded}
      layout={layout}
      paddingStart={paddingStart}
      paddingEnd={paddingEnd}
      sorts={<Sorts />}
      filters={<Filters />}
      separate={sorts.length > 0 && filters.length > 0}
    />
  );
}

export default DatabaseConditions;
