import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as Y from 'yjs';

import { createRowDoc } from '@/application/database-yjs/__tests__/test-helpers';
import { DatabaseContext, DatabaseContextState, DatabaseSearchQueryContext } from '@/application/database-yjs/context';
import { CalculationType, FieldType } from '@/application/database-yjs/database.type';
import { VerificationViewSettings } from '@/application/page-verification/types';
import {
  YDatabase,
  YDatabaseCalculation,
  YDatabaseCalculations,
  YDatabaseField,
  YDatabaseFields,
  YDatabaseView,
  YDatabaseViews,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
} from '@/application/types';

import { GridCalculateRowCell, GridCalculateRowCellWithValues } from '../GridCalculateRowCell';

import type { ReactNode } from 'react';

const mockUpdateSettings = jest.fn();
const mockNotifyError = jest.fn();
let mockSettings: VerificationViewSettings;

jest.mock('@/application/page-verification/database', () => ({
  useDatabaseVerification: () => ({ settings: mockSettings, updateSettings: mockUpdateSettings }),
}));

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/_shared/notify', () => ({ notify: { error: (text: string) => mockNotifyError(text) } }));
jest.mock('@/components/database/components/grid/grid-calculation-cell/CalcationMenu', () => ({
  __esModule: true,
  default: ({
    calculation,
    open,
    onChangeType,
    onClear,
  }: {
    calculation?: unknown;
    open?: boolean;
    onChangeType: (type: CalculationType) => void;
    onClear: () => void;
  }) =>
    open ? (
      <>
        <button onClick={() => onChangeType(CalculationType.Count)}>Count</button>
        {calculation ? <button onClick={onClear}>Clear</button> : null}
      </>
    ) : null,
}));
jest.mock('@/components/database/components/grid/grid-calculation-cell', () => ({
  CalculationCell: ({ cell }: { cell?: { type: CalculationType; value: string } }) =>
    cell ? (
      <output data-testid='calculation-value' data-type={cell.type}>
        {cell.value}
      </output>
    ) : null,
}));

const fieldId = 'amount';
const rowOrders = ['a', 'b', 'c'].map((id) => ({ id, height: 36 }));
const completeCells = new Map<string, unknown>([
  ['a', '10'],
  ['b', '20'],
  ['c', '30'],
]);
const documents: YDoc[] = [];

function fixture(readOnly = false, isDashboardWidget = false) {
  const databaseDoc = new Y.Doc() as YDoc;
  const database = new Y.Map() as YDatabase;
  const fields = new Y.Map() as YDatabaseFields;
  const field = new Y.Map() as YDatabaseField;
  const views = new Y.Map() as YDatabaseViews;
  const view = new Y.Map() as YDatabaseView;
  const calculations = new Y.Array() as YDatabaseCalculations;
  const calculation = new Y.Map() as YDatabaseCalculation;

  field.set(YjsDatabaseKey.id, fieldId);
  field.set(YjsDatabaseKey.type, FieldType.Number);
  fields.set(fieldId, field);
  calculation.set(YjsDatabaseKey.id, 'sum');
  calculation.set(YjsDatabaseKey.field_id, fieldId);
  calculation.set(YjsDatabaseKey.type, CalculationType.Sum);
  calculation.set(YjsDatabaseKey.calculation_value, '60');
  calculations.push([calculation]);
  view.set(YjsDatabaseKey.calculations, calculations);
  views.set('view', view);
  database.set(YjsDatabaseKey.id, 'database');
  database.set(YjsDatabaseKey.fields, fields);
  database.set(YjsDatabaseKey.views, views);
  databaseDoc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);

  const liveRows = Object.fromEntries(
    Array.from(completeCells, ([id, data]) => [
      id,
      createRowDoc(id, 'database', { [fieldId]: { fieldType: FieldType.Number, data } }),
    ])
  );

  documents.push(databaseDoc, ...Object.values(liveRows));
  const context = {
    databaseDoc,
    databasePageId: 'view',
    activeViewId: 'view',
    workspaceId: 'workspace',
    rowMap: { a: liveRows.a },
    readOnly,
    ensureRow: jest.fn(),
    isDashboardWidget,
  } as DatabaseContextState;
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <DatabaseContext.Provider value={context}>{children}</DatabaseContext.Provider>
  );

  return { context, Wrapper, calculation, liveRows, databaseDoc, field, calculations };
}

/** The type and value of the shown calculation, or null without one. */
function shownCalculation() {
  const cell = screen.queryByTestId('calculation-value');

  return cell && `${cell.dataset.type}:${cell.textContent}`;
}

describe('GridCalculateRowCellWithValues', () => {
  beforeEach(() => {
    mockSettings = {};
    mockUpdateSettings.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => {
    cleanup();
    documents.splice(0).forEach((doc) => doc.destroy());
  });

  it('preserves a saved sum until the full snapshot is ready, without reading the live subset', async () => {
    const { Wrapper, calculation } = fixture();
    const { rerender } = render(
      <GridCalculateRowCellWithValues fieldId={fieldId} cells={new Map([['a', '10']])} ready={false} />,
      { wrapper: Wrapper }
    );

    expect(calculation.get(YjsDatabaseKey.calculation_value)).toBe('60');
    rerender(<GridCalculateRowCellWithValues fieldId={fieldId} cells={completeCells} ready />);
    expect(calculation.get(YjsDatabaseKey.calculation_value)).toBe('60');

    const updated = new Map(completeCells).set('c', '60');

    rerender(<GridCalculateRowCellWithValues fieldId={fieldId} cells={updated} ready />);
    await waitFor(() => expect(calculation.get(YjsDatabaseKey.calculation_value)).toBe('90'));
  });

  it('preserves the last complete sum while an added row is loading', async () => {
    const { Wrapper, calculation } = fixture();
    const { rerender } = render(<GridCalculateRowCellWithValues fieldId={fieldId} cells={completeCells} ready />, {
      wrapper: Wrapper,
    });

    rerender(<GridCalculateRowCellWithValues fieldId={fieldId} cells={completeCells} ready={false} />);
    expect(calculation.get(YjsDatabaseKey.calculation_value)).toBe('60');
    rerender(<GridCalculateRowCellWithValues fieldId={fieldId} cells={new Map(completeCells).set('d', '40')} ready />);
    await waitFor(() => expect(calculation.get(YjsDatabaseKey.calculation_value)).toBe('100'));
  });

  it('does not persist calculations from read-only views', () => {
    const { Wrapper, calculation } = fixture(true);

    render(<GridCalculateRowCellWithValues fieldId={fieldId} cells={new Map([['a', '999']])} ready />, {
      wrapper: Wrapper,
    });
    expect(calculation.get(YjsDatabaseKey.calculation_value)).toBe('60');
  });

  it('retains the existing Grid live-row selector behavior', async () => {
    const { Wrapper, context, calculation, liveRows } = fixture();
    const { rerender } = render(<GridCalculateRowCell fieldId={fieldId} rowOrders={rowOrders} />, {
      wrapper: Wrapper,
    });

    await waitFor(() => expect(calculation.get(YjsDatabaseKey.calculation_value)).toBe('10'));
    context.rowMap = liveRows;
    rerender(<GridCalculateRowCell fieldId={fieldId} rowOrders={rowOrders} />);
    await waitFor(() => expect(calculation.get(YjsDatabaseKey.calculation_value)).toBe('60'));
  });

  it.each([undefined, null])('does not use dormant Number Sum when the Verification selection is %s', (selection) => {
    const f = fixture();

    f.field.set(YjsDatabaseKey.type, FieldType.Verification);
    mockSettings = { calculation: selection };
    render(<GridCalculateRowCellWithValues fieldId={fieldId} cells={completeCells} ready />, { wrapper: f.Wrapper });
    expect(shownCalculation()).toBeNull();
    expect(f.calculation.get(YjsDatabaseKey.type)).toBe(CalculationType.Sum);
    expect(f.calculation.get(YjsDatabaseKey.calculation_value)).toBe('60');
  });

  it('clears only the Cloud selection and retains the dormant native calculation', async () => {
    const f = fixture();

    f.field.set(YjsDatabaseKey.type, FieldType.Verification);
    mockSettings = { calculation: 'count' };
    mockUpdateSettings.mockImplementation(async (patch: VerificationViewSettings) => {
      mockSettings = { ...mockSettings, ...patch };
    });
    const { rerender } = render(<GridCalculateRowCellWithValues fieldId={fieldId} cells={completeCells} ready />, {
      wrapper: f.Wrapper,
    });

    expect(shownCalculation()).toBe(`${CalculationType.Count}:3`);
    fireEvent.click(screen.getByTestId(`grid-calculate-cell-${fieldId}`));
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(mockUpdateSettings).toHaveBeenCalledWith({ calculation: null }));
    rerender(<GridCalculateRowCellWithValues fieldId={fieldId} cells={completeCells} ready />);
    expect(shownCalculation()).toBeNull();
    expect(f.calculations.length).toBe(1);
    expect(f.calculation.get(YjsDatabaseKey.type)).toBe(CalculationType.Sum);
  });

  it('shows and can remove the Cloud selection while the statuses load', () => {
    const f = fixture();

    f.field.set(YjsDatabaseKey.type, FieldType.Verification);
    mockSettings = { calculation: 'count' };
    render(<GridCalculateRowCellWithValues fieldId={fieldId} cells={null} ready={false} />, { wrapper: f.Wrapper });

    expect(shownCalculation()).toBe(`${CalculationType.Count}:`);
    fireEvent.click(screen.getByTestId(`grid-calculate-cell-${fieldId}`));
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(mockUpdateSettings).toHaveBeenCalledWith({ calculation: null });
  });

  it('tells in a translated sentence that the Cloud selection could not be saved', async () => {
    const f = fixture();

    f.field.set(YjsDatabaseKey.type, FieldType.Verification);
    mockUpdateSettings.mockRejectedValue(new Error('Verification settings are read-only'));
    render(<GridCalculateRowCellWithValues fieldId={fieldId} cells={completeCells} ready />, { wrapper: f.Wrapper });
    fireEvent.click(screen.getByTestId(`grid-calculate-cell-${fieldId}`));
    fireEvent.click(screen.getByRole('button', { name: 'Count' }));

    await waitFor(() => expect(mockNotifyError).toHaveBeenCalledWith('grid.verification.updateFailed'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('restores the original Number calculation after a Verification roundtrip', () => {
    const f = fixture();

    f.field.set(YjsDatabaseKey.type, FieldType.Verification);
    mockSettings = { calculation: 'count' };
    const { rerender } = render(<GridCalculateRowCellWithValues fieldId={fieldId} cells={completeCells} ready />, {
      wrapper: f.Wrapper,
    });

    expect(shownCalculation()).toBe(`${CalculationType.Count}:3`);
    act(() => {
      f.field.set(YjsDatabaseKey.type, FieldType.Number);
    });
    rerender(<GridCalculateRowCellWithValues fieldId={fieldId} cells={completeCells} ready />);
    expect(shownCalculation()).toBe(`${CalculationType.Sum}:60`);
    expect(f.calculations.length).toBe(1);
  });

  it('does not delete Number Sum when an older Verification settings write finishes after conversion', async () => {
    const f = fixture();
    let finish!: () => void;
    const saved = new Promise<void>((resolve) => {
      finish = resolve;
    });

    f.field.set(YjsDatabaseKey.type, FieldType.Verification);
    mockUpdateSettings.mockReturnValueOnce(saved);
    const { rerender } = render(
      <GridCalculateRowCellWithValues fieldId={fieldId} cells={completeCells} ready={false} />,
      { wrapper: f.Wrapper }
    );

    fireEvent.click(screen.getByTestId(`grid-calculate-cell-${fieldId}`));
    fireEvent.click(screen.getByRole('button', { name: 'Count' }));
    expect(mockUpdateSettings).toHaveBeenCalledWith({ calculation: 'count' });
    act(() => {
      f.field.set(YjsDatabaseKey.type, FieldType.Number);
    });
    rerender(<GridCalculateRowCellWithValues fieldId={fieldId} cells={completeCells} ready={false} />);
    await act(async () => {
      finish();
      await saved;
    });
    expect(f.calculations.length).toBe(1);
    expect(f.calculation.get(YjsDatabaseKey.type)).toBe(CalculationType.Sum);
    expect(f.calculation.get(YjsDatabaseKey.calculation_value)).toBe('60');
  });

  it.each([
    ['in a grid', false, ''],
    ['in a dashboard widget', true, ''],
    ['while a row search is active', false, 'launch'],
  ])('calculates the Cloud selection, not the dormant Number Sum, %s', (_case, isDashboardWidget, query) => {
    const f = fixture(false, isDashboardWidget);

    f.field.set(YjsDatabaseKey.type, FieldType.Verification);
    mockSettings = { calculation: 'percent_empty' };
    render(
      <DatabaseSearchQueryContext.Provider value={query}>
        <GridCalculateRowCellWithValues
          fieldId={fieldId}
          cells={
            new Map([
              ['a', 'Verified'],
              ['b', ''],
            ])
          }
          ready
        />
      </DatabaseSearchQueryContext.Provider>,
      { wrapper: f.Wrapper }
    );
    expect(shownCalculation()).toBe(`${CalculationType.PercentEmpty}:50`);
    expect(f.calculation.get(YjsDatabaseKey.calculation_value)).toBe('60');
  });

  describe('inside a dashboard widget (WP07 P0-5)', () => {
    it('inside a dashboard widget a writer never writes calculation_value', async () => {
      const { Wrapper, calculation, databaseDoc } = fixture(false, true);
      const updates = jest.fn();

      databaseDoc.on('update', updates);
      render(<GridCalculateRowCellWithValues fieldId={fieldId} cells={new Map([['a', '10']])} ready />, {
        wrapper: Wrapper,
      });
      await waitFor(() => expect(screen.getByTestId('calculation-value').textContent).toBe('10'));
      expect(calculation.get(YjsDatabaseKey.calculation_value)).toBe('60');
      expect(updates).not.toHaveBeenCalled();
    });

    it('shows the value computed from the widget rows', async () => {
      const { Wrapper } = fixture(true, true);
      const { rerender } = render(
        <GridCalculateRowCellWithValues
          fieldId={fieldId}
          cells={
            new Map([
              ['a', '10'],
              ['c', '30'],
            ])
          }
          ready
        />,
        { wrapper: Wrapper }
      );

      // Readers see the widget's own total too, not the shared one.
      await waitFor(() => expect(screen.getByTestId('calculation-value').textContent).toBe('40'));
      rerender(<GridCalculateRowCellWithValues fieldId={fieldId} cells={new Map([['a', '10']])} ready={false} />);
      expect(screen.getByTestId('calculation-value').textContent).toBe('');
    });

    it('outside widgets it still persists as before', async () => {
      const { Wrapper, calculation } = fixture(false, false);

      render(<GridCalculateRowCellWithValues fieldId={fieldId} cells={new Map([['a', '10']])} ready />, {
        wrapper: Wrapper,
      });
      await waitFor(() => expect(calculation.get(YjsDatabaseKey.calculation_value)).toBe('10'));
      expect(screen.getByTestId('calculation-value').textContent).toBe('10');
    });
  });

  describe('while a row search is active (WP09 §1.2)', () => {
    it('never writes calculation_value and shows the value of the searched rows', async () => {
      const { Wrapper, calculation, databaseDoc } = fixture(false, false);
      const updates = jest.fn();

      databaseDoc.on('update', updates);
      render(
        <Wrapper>
          <DatabaseSearchQueryContext.Provider value='launch'>
            <GridCalculateRowCellWithValues
              fieldId={fieldId}
              cells={
                new Map([
                  ['a', '10'],
                  ['b', '20'],
                ])
              }
              ready
            />
          </DatabaseSearchQueryContext.Provider>
        </Wrapper>
      );
      await waitFor(() => expect(screen.getByTestId('calculation-value').textContent).toBe('30'));
      expect(calculation.get(YjsDatabaseKey.calculation_value)).toBe('60');
      expect(updates).not.toHaveBeenCalled();
    });

    it('persists again once the search is cleared', async () => {
      const { Wrapper, calculation } = fixture(false, false);
      const cells = new Map([['a', '10']]);
      const { rerender } = render(
        <Wrapper>
          <DatabaseSearchQueryContext.Provider value='launch'>
            <GridCalculateRowCellWithValues fieldId={fieldId} cells={cells} ready />
          </DatabaseSearchQueryContext.Provider>
        </Wrapper>
      );

      await waitFor(() => expect(screen.getByTestId('calculation-value').textContent).toBe('10'));
      expect(calculation.get(YjsDatabaseKey.calculation_value)).toBe('60');
      rerender(
        <Wrapper>
          <DatabaseSearchQueryContext.Provider value=''>
            <GridCalculateRowCellWithValues fieldId={fieldId} cells={cells} ready />
          </DatabaseSearchQueryContext.Provider>
        </Wrapper>
      );
      await waitFor(() => expect(calculation.get(YjsDatabaseKey.calculation_value)).toBe('10'));
    });
  });
});
