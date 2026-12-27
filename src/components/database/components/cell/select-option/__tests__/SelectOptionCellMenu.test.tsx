import { fireEvent, render, screen } from '@testing-library/react';

import SelectOptionCellMenu from '@/components/database/components/cell/select-option/SelectOptionCellMenu';
import { createGridInteractionStore, GridInteractionContext } from '@/components/database/grid/useGridContext';

import type { ReactNode } from 'react';

const mockOptions = [
  { color: 'Purple', id: 'design', name: 'Design' },
  { color: 'Pink', id: 'marketing', name: 'Marketing' },
];
const mockUpdateCell = jest.fn();
const mockAddOption = jest.fn(({ id }: { id: string }) => id);

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@/application/database-yjs', () => ({
  FieldType: { MultiSelect: 4, SingleSelect: 3 },
  ...jest.requireActual('@/application/database-yjs/fields/select-option/select_option.type'),
  parseSelectOptionTypeOptions: () => ({ options: mockOptions }),
  useFieldSelector: (fieldId: string) => ({ clock: 0, field: { get: () => (fieldId === 'multi' ? 4 : 3) } }),
  useSelectFieldOptions: (_fieldId: string, search: string) =>
    mockOptions.filter((option) => option.name.toLowerCase().includes(search.toLowerCase())),
  useReadOnly: () => true,
  useDatabaseViewId: () => 'view',
}));

jest.mock('@/application/database-yjs/dispatch', () => ({
  useAddSelectOption: () => mockAddOption,
  useReorderSelectFieldOptions: () => jest.fn(),
  useUpdateCellDispatch: () => mockUpdateCell,
}));

jest.mock('@/components/_shared/tag', () => ({
  Tag: ({ label }: { label: string }) => <span>{label}</span>,
}));

jest.mock('@/components/database/components/property/select/OptionMenu', () => () => null);

jest.mock('@/components/ui/popover', () => ({
  Popover: ({
    children,
    modal,
    onOpenChange,
  }: {
    children: ReactNode;
    modal?: boolean;
    onOpenChange?: (open: boolean) => void;
  }) => (
    <div data-modal={modal ? 'true' : undefined} data-testid='select-option-popover'>
      <button onClick={() => onOpenChange?.(false)} type='button'>
        Dismiss popover
      </button>
      {children}
    </div>
  ),
  PopoverContent: ({
    children,
    'data-database-history-scope': historyScopeId,
    'data-testid': testId,
  }: {
    children: ReactNode;
    'data-database-history-scope'?: string;
    'data-testid'?: string;
  }) => (
    <div data-database-history-scope={historyScopeId} data-testid={testId}>
      {children}
    </div>
  ),
  PopoverTrigger: () => null,
}));

function historyEventInit(redo = false): KeyboardEventInit {
  const modifier = /Mac|iPod|iPhone|iPad/.test(window.navigator.platform) ? { metaKey: true } : { ctrlKey: true };

  return { bubbles: true, cancelable: true, key: 'z', shiftKey: redo, ...modifier };
}

function dispatchHistoryEvent(target: Element, redo = false) {
  const event = new KeyboardEvent('keydown', historyEventInit(redo));

  Object.defineProperty(event, 'which', { value: 90 });
  fireEvent(target, event);
}

describe('SelectOptionCellMenu', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  function menu(fieldId: string, selectOptionIds: string[] = []) {
    return (
      <SelectOptionCellMenu
        fieldId={fieldId}
        rowId='row-1'
        open
        onOpenChange={jest.fn()}
        selectOptionIds={selectOptionIds}
      />
    );
  }

  it.each(['single', 'multi'])('reveals %s select rows on wrap and ignores a stationary pointer', (fieldId) => {
    render(menu(fieldId));
    const input = screen.getByRole('textbox');
    const first = screen.getByTestId('select-option-design');
    const last = screen.getByTestId('select-option-marketing');
    const list = first.parentElement!;

    Object.defineProperty(list, 'clientHeight', { value: 60 });
    Object.defineProperties(first, { offsetTop: { value: 4 }, offsetHeight: { value: 48 } });
    Object.defineProperties(last, { offsetTop: { value: 52 }, offsetHeight: { value: 36 } });

    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(list.scrollTop).toBe(28);
    fireEvent.mouseEnter(first);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(mockUpdateCell.mock.calls[0][0]).toBe('marketing');
    fireEvent.keyDown(input, { key: 'ArrowDown', repeat: true });
    expect(list.scrollTop).toBe(4);

    list.scrollTop = 20;
    fireEvent.mouseMove(last);
    expect(list.scrollTop).toBe(20);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(mockUpdateCell.mock.calls[1][0]).toBe('marketing');
  });

  it('reveals the first option if the active option is removed while scrolled down', () => {
    const { rerender } = render(menu('multi'));
    const input = screen.getByRole('textbox');
    const list = screen.getByTestId('select-option-design').parentElement!;

    fireEvent.keyDown(input, { key: 'ArrowUp' });
    list.scrollTop = 32;
    rerender(menu('multi', ['marketing']));
    expect(list.scrollTop).toBe(32);

    const removed = mockOptions.pop()!;

    try {
      rerender(menu('multi'));
      expect(list.scrollTop).toBe(0);
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(mockUpdateCell.mock.calls[0][0]).toBe('design');
    } finally {
      mockOptions.push(removed);
    }
  });

  it('keeps the list still during composition and reveals the first result on commit', () => {
    render(menu('single'));
    const input = screen.getByRole('textbox');
    const list = screen.getByTestId('select-option-design').parentElement!;

    list.scrollTop = 28;
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: 'Mar' } });
    expect(screen.getByTestId('select-option-design')).toBeTruthy();
    expect(list.scrollTop).toBe(28);
    fireEvent.compositionEnd(input);
    expect(screen.queryByTestId('select-option-design')).toBeNull();
    expect(list.scrollTop).toBe(0);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(mockUpdateCell.mock.calls[0][0]).toBe('marketing');
  });

  it('wraps through Create and leaves IME navigation and commit to the input', () => {
    render(menu('single'));
    const input = screen.getByRole('textbox');

    fireEvent.change(input, { target: { value: 'ing' } });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(fireEvent.keyDown(input, { key: 'ArrowDown', isComposing: true })).toBe(true);
    expect(fireEvent.keyDown(input, { key: 'Enter', isComposing: true })).toBe(true);
    expect(fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 })).toBe(true);
    expect(mockUpdateCell).not.toHaveBeenCalled();
    expect(mockAddOption).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(mockAddOption.mock.calls[0][0]).toMatchObject({ name: 'ing' });
  });

  it('reveals the newest chips on a bulk addition and respects subsequent manual scrolling', () => {
    const { rerender } = render(menu('multi'));
    const input = screen.getByRole('textbox');
    const strip = input.parentElement!.parentElement!;

    Object.defineProperties(strip, { clientWidth: { value: 200 }, scrollWidth: { value: 315 } });
    rerender(menu('multi', ['design', 'marketing']));
    expect(strip.scrollLeft).toBe(115);
    strip.scrollLeft = 28;
    rerender(menu('multi', ['design', 'marketing']));
    expect(strip.scrollLeft).toBe(28);
    rerender(menu('multi', ['design']));
    expect(strip.scrollLeft).toBe(28);
  });

  it('uses a generated ID when a new label contains the cell delimiter', () => {
    render(
      <SelectOptionCellMenu fieldId='department' onOpenChange={jest.fn()} open rowId='row-1' selectOptionIds={[]} />
    );
    const search = screen.getByRole('textbox');

    fireEvent.change(search, { target: { value: ' Design ' } });
    expect(screen.queryByText('button.create')).toBeNull();
    fireEvent.change(search, { target: { value: 'East, West' } });
    fireEvent.click(screen.getByText('button.create'));

    const [choice, historyGroup] = mockAddOption.mock.calls[0];

    expect(choice).toMatchObject({ name: 'East, West' });
    expect(choice.id).toBeTruthy();
    expect(choice.id).not.toContain(',');
    expect(mockUpdateCell).toHaveBeenCalledWith(choice.id, undefined, { historyGroup });
  });

  it.each([
    ['undo', false],
    ['redo', true],
  ])('lets database %s escape after an option selection', (_name, redo) => {
    render(
      <SelectOptionCellMenu
        fieldId='department'
        onOpenChange={jest.fn()}
        open
        rowId='row-1'
        selectOptionIds={['design']}
      />
    );

    fireEvent.click(screen.getByTestId('select-option-marketing'));

    const searchInput = screen.getByRole('textbox');
    const onDocumentKeyDown = jest.fn();

    expect(searchInput.getAttribute('data-database-history-hotkeys')).toBe('true');
    document.addEventListener('keydown', onDocumentKeyDown);
    dispatchHistoryEvent(searchInput, redo);
    document.removeEventListener('keydown', onDocumentKeyDown);

    expect(onDocumentKeyDown).toHaveBeenCalledTimes(1);
  });

  it('keeps undo inside the search input while the query is dirty', () => {
    render(
      <SelectOptionCellMenu
        fieldId='department'
        onOpenChange={jest.fn()}
        open
        rowId='row-1'
        selectOptionIds={['design']}
      />
    );

    const searchInput = screen.getByRole('textbox');
    const onDocumentKeyDown = jest.fn();

    fireEvent.change(searchInput, { target: { value: 'Mar' } });
    expect(searchInput.getAttribute('data-database-history-hotkeys')).toBeNull();

    document.addEventListener('keydown', onDocumentKeyDown);
    dispatchHistoryEvent(searchInput);
    document.removeEventListener('keydown', onDocumentKeyDown);

    expect(onDocumentKeyDown).not.toHaveBeenCalled();
  });

  it('restores the owning grid history scope when its modal popup closes', () => {
    const store = createGridInteractionStore();
    const restoreHistoryFocus = jest.fn();
    const onOpenChange = jest.fn();

    render(
      <GridInteractionContext.Provider
        value={{
          historyScopeId: 'grid-history-scope',
          restoreHistoryFocus,
          setActiveCell: store.setActiveCell,
          setHoverRowKey: store.setHoverRowKey,
          store,
        }}
      >
        <SelectOptionCellMenu
          fieldId='department'
          onOpenChange={onOpenChange}
          open
          rowId='row-1'
          selectOptionIds={['design']}
        />
      </GridInteractionContext.Provider>
    );

    expect(screen.getByTestId('select-option-popover').getAttribute('data-modal')).toBe('true');
    expect(screen.getByTestId('select-option-menu').getAttribute('data-database-history-scope')).toBe(
      'grid-history-scope'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss popover' }));

    expect(restoreHistoryFocus).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
