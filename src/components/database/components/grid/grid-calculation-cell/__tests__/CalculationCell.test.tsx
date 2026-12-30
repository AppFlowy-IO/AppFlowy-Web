import { render, screen } from '@testing-library/react';
import * as Y from 'yjs';

import { CalculationType, FieldType } from '@/application/database-yjs/database.type';
import { YDatabaseField, YjsDatabaseKey } from '@/application/types';
import { TooltipProvider } from '@/components/ui/tooltip';

import { CalculationCell } from '../CalculationCell';

let mockField: YDatabaseField;

jest.mock('@/application/database-yjs', () => ({
  ...jest.requireActual('@/application/database-yjs/database.type'),
  useFieldSelector: () => ({ field: mockField, clock: 0 }),
}));
jest.mock('@/application/database-yjs/selector', () => ({
  useCalculationFieldType: () => jest.requireActual('@/application/database-yjs/database.type').FieldType.Verification,
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key.split('.').pop() }) }));

it.each([
  [CalculationType.PercentNotEmpty, '66.66666666666667', 'percentNotEmpty', '66.67%'],
  [CalculationType.PercentEmpty, '25', 'percentEmpty', '25%'],
  [CalculationType.CountUnique, '2', 'countUnique', '2'],
])('cuts the name of calculation %s and not its number', (type, value, name, number) => {
  mockField = new Y.Doc().getMap('field') as unknown as YDatabaseField;
  mockField.set(YjsDatabaseKey.type, FieldType.Verification);
  render(
    <TooltipProvider>
      <CalculationCell cell={{ id: 'verification', fieldId: 'verification', type, value }} />
    </TooltipProvider>
  );

  expect(screen.getByText(name).className).toContain('truncate');
  expect(screen.getByText(number)).toBeTruthy();
});
