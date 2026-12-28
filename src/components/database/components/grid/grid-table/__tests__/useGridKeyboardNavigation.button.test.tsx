import { fireEvent, render, screen } from '@testing-library/react';

import { FieldType } from '@/application/database-yjs/database.type';
import { GridColumnType } from '@/components/database/components/grid/grid-column/useRenderFields';
import { RenderRowType } from '@/components/database/components/grid/grid-row';

import { useGridKeyboardNavigation } from '../useGridKeyboardNavigation';

jest.mock('@/components/database/components/grid/grid-column/useRenderFields', () => ({ GridColumnType: { Field: 0 } }));
jest.mock('@/components/database/components/grid/grid-row', () => ({
  RenderRowType: { Row: 'row' },
  getRenderRowKey: ({ key }: { key: string }) => key,
}));

const rows = [{ type: RenderRowType.Row, rowId: 'r', key: 'r' }];
const columns = [
  ['name', FieldType.RichText],
  ['send', FieldType.Button],
  ['done', FieldType.Checkbox],
].map(([fieldId, fieldType]) => ({
  type: GridColumnType.Field,
  fieldId: String(fieldId),
  fieldType: fieldType as FieldType,
  width: 100,
}));
const opened = jest.fn();
const pressed = jest.fn();

function Grid({ active = true }: { active?: boolean }) {
  const onKeyDownCapture = useGridKeyboardNavigation(
    rows,
    columns,
    { scrollToIndex: jest.fn(), measurementsCache: [{ start: 0 }], scrollElement: null },
    { scrollToIndex: jest.fn() }
  );

  return (
    <div onKeyDownCapture={onKeyDownCapture}>
      {columns.map(({ fieldId, fieldType }, column) => (
        <div
          key={fieldId}
          tabIndex={-1}
          data-testid={fieldId}
          data-grid-row={0}
          data-grid-column={column}
          data-row-key='r'
          data-column-id={fieldId}
          onClick={() => opened(fieldId)}
        >
          {fieldType === FieldType.Button && active && (
            <button
              onClick={(event) => {
                event.stopPropagation();
                pressed();
              }}
            >
              Send
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

const press = (key: string) => fireEvent.keyDown(document.activeElement as Element, { key });

beforeAll(() => void (HTMLElement.prototype.scrollIntoView = jest.fn()));
beforeEach(() => jest.clearAllMocks());

it('presses the button of a selected Button cell with Enter and only opens the other cells', () => {
  render(<Grid />);
  screen.getByTestId('name').focus();
  press('ArrowRight');
  expect(document.activeElement).toBe(screen.getByTestId('send'));
  press('Enter');
  expect(pressed).toHaveBeenCalledTimes(1);
  expect(opened).not.toHaveBeenCalled();
  press('ArrowRight');
  press('Enter');
  expect(pressed).toHaveBeenCalledTimes(1);
  expect(opened.mock.calls).toEqual([['done']]);
});

it.each([
  ['ArrowLeft', 'name'],
  ['ArrowRight', 'done'],
  ['Tab', 'done'],
])('goes on from the button with %s, where a closed dialog leaves the focus', (key, next) => {
  render(<Grid />);
  screen.getByText('Send').focus();
  press(key);
  expect(document.activeElement).toBe(screen.getByTestId(next));
});

it('selects a Button cell that has no button, as on a server without automations', () => {
  render(<Grid active={false} />);
  screen.getByTestId('send').focus();
  press('Enter');
  expect(opened.mock.calls).toEqual([['send']]);
});
