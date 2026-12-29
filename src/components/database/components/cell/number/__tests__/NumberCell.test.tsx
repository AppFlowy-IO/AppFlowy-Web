import { render, screen } from '@testing-library/react';
import * as Y from 'yjs';

import type { NumberCell as NumberCellType } from '@/application/database-yjs/cell.type';
import { FieldType } from '@/application/database-yjs/database.type';
import { NumberFormat } from '@/application/database-yjs/fields/number/number.type';
import { YjsDatabaseKey } from '@/application/types';
import { useFieldTypeOption } from '@/components/database/components/cell/Cell.hooks';
import { NumberCell } from '@/components/database/components/cell/number/NumberCell';

jest.mock('@/application/database-yjs/dispatch', () => ({ useUpdateCellDispatch: jest.fn() }));
jest.mock('@/components/database/components/cell/Cell.hooks', () => ({
  useCameBackOpen: () => false,
  useFieldTypeOption: jest.fn(),
}));
jest.mock('@/components/_shared/notify', () => ({ notify: { error: jest.fn() } }));
jest.mock('@/utils/runtime-config', () => ({ getConfigValue: (_key: string, fallback: string) => fallback }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

describe('NumberCell', () => {
  it.each([
    [NumberFormat.NorwegianKrone, '2500.00', 'NOK\u00a02,500.00', '2500'],
    [NumberFormat.Yen, '2500.4', '¥2,500', '2500.4'],
    [NumberFormat.Percent, '0.5', '50%', '0.5'],
    [NumberFormat.Percent, '50%', '50%', '0.5'],
    [NumberFormat.Rupee, '12,34,567', '₹1,234,567.00', '1234567'],
    [NumberFormat.Num, 'oops', '', 'oops'],
  ])('shows and edits a number in format %i that is stored as %s', (format, data, shown, edited) => {
    const option = new Y.Doc().getMap('option');

    option.set(YjsDatabaseKey.format, format);
    jest.mocked(useFieldTypeOption).mockReturnValue(option as never);
    const cell = { fieldType: FieldType.Number, data, createdAt: 0, lastModified: 0 } as NumberCellType;
    const { container, rerender } = render(<NumberCell cell={cell} fieldId='amount' rowId='row' />);

    expect(container.textContent).toBe(shown);
    rerender(<NumberCell cell={cell} fieldId='amount' rowId='row' editing />);
    expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe(edited);
  });
});
