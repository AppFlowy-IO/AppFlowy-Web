import { fireEvent, render, screen, within } from '@testing-library/react';

import { RenderRow, RenderRowType } from '@/components/database/components/grid/grid-row/useRenderRows';

import { useGridVirtualizer } from '../useGridVirtualizer';

let mockPinColumnHeader = false;

jest.mock('@/application/database-yjs', () => ({ PADDING_END: 100 }));
jest.mock('@/components/database/grid/useGridContext', () => ({
  ...jest.requireActual('@/components/database/grid/useGridContext'),
  useGridOptions: () => ({ viewport: { scroll: 'inner', pinColumnHeader: mockPinColumnHeader } }),
}));
jest.mock('@/components/database/components/grid/grid-row', () =>
  jest.requireActual('@/components/database/components/grid/grid-row/useRenderRows')
);
jest.mock('@/components/database/components/grid/grid-column/useRenderFields', () => ({
  GridColumnType: { Field: 0, NewProperty: 1 },
}));
jest.mock('@/components/global-comment/utils', () => ({ getScrollParent: jest.fn() }));
jest.mock('@/utils/platform', () => ({ getPlatform: () => ({ isMobile: false }) }));

const ROW_HEIGHT = 36;
const EDITED_ROW = 'row-2';
const header: RenderRow = { type: RenderRowType.Header, key: 'header' };
// As in a grouped grid, the key of a row is not its id.
const rows: RenderRow[] = Array.from({ length: 100 }, (_, index) => ({
  type: RenderRowType.Row,
  rowId: `id-${index}`,
  key: `row-${index}`,
}));

/** The third row has an open cell. */
function Grid({ data, unsaved = true, name = 'grid' }: { data: RenderRow[]; unsaved?: boolean; name?: string }) {
  const { parentRef, virtualizer } = useGridVirtualizer({ data, columns: [] });

  return (
    <div ref={parentRef} data-testid={name}>
      {virtualizer.getVirtualItems().map((row) => (
        <div key={row.key} data-index={row.index}>
          <div data-row-key={row.key}>
            {row.key === EDITED_ROW && <textarea defaultValue='-1' data-unsaved={unsaved || undefined} />}
          </div>
        </div>
      ))}
    </div>
  );
}

const editorOf = () => screen.getByRole<HTMLTextAreaElement>('textbox');
const scrollTo = (row: number, name = 'grid') =>
  fireEvent.scroll(screen.getByTestId(name), { target: { scrollTop: row * ROW_HEIGHT } });
const renderedRows = (name = 'grid') =>
  Array.from(screen.getByTestId(name).querySelectorAll<HTMLElement>('[data-index]'), (row) => Number(row.dataset.index));
const span = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);

describe('a grid row with unsaved input', () => {
  const originalResizeObserver = window.ResizeObserver;
  const originalScrollTo = HTMLElement.prototype.scrollTo;

  beforeEach(() => {
    mockPinColumnHeader = false;
    window.ResizeObserver = class {
      observe = jest.fn();
      unobserve = jest.fn();
      disconnect = jest.fn();
    };
    jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(360);
    jest.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800);
    HTMLElement.prototype.scrollTo = jest.fn();
  });

  afterEach(() => {
    window.ResizeObserver = originalResizeObserver;
    HTMLElement.prototype.scrollTo = originalScrollTo;
    jest.restoreAllMocks();
  });

  it('stays when the user scrolls it away, until the user leaves the cell', () => {
    render(<Grid data={rows} />);
    const editor = editorOf();

    editor.focus();
    scrollTo(60);
    expect(editorOf()).toBe(editor);
    expect(document.activeElement).toBe(editor);
    expect(renderedRows()).toEqual([2, ...span(50, 79)]);

    editor.blur();
    scrollTo(61);
    expect(renderedRows()).toEqual(span(51, 80));
  });

  it.each([
    { to: 'the end', move: () => [...rows.slice(0, 2), ...rows.slice(3), rows[2]], from: 0, index: 99 },
    { to: 'the start', move: () => [rows[2], ...rows.slice(0, 2), ...rows.slice(3)], from: 50, index: 0 },
  ])('keeps its editor when it moves to $to', ({ move, from, index }) => {
    const { rerender } = render(<Grid data={rows} />);
    const editor = editorOf();

    editor.focus();
    scrollTo(from);
    editor.setSelectionRange(1, 1);
    rerender(<Grid data={move()} />);
    expect(editorOf()).toBe(editor);
    expect(document.activeElement).toBe(editor);
    expect([editor.value, editor.selectionStart]).toEqual(['-1', 1]);
    expect(renderedRows()).toContain(index);
    expect(renderedRows()).toEqual([...renderedRows()].sort((a, b) => a - b));
  });

  it('stays next to the header of a dashboard widget', () => {
    mockPinColumnHeader = true;
    render(<Grid data={[header, ...rows]} />);
    editorOf().focus();
    scrollTo(60);
    expect(renderedRows()).toEqual([0, 3, ...span(50, 79)]);
  });

  it('is not one whose cell is only open', () => {
    render(<Grid data={rows} unsaved={false} />);
    editorOf().focus();
    scrollTo(60);
    expect(renderedRows()).toEqual(span(50, 79));
  });

  it('stays while an input method composes text in it', () => {
    render(<Grid data={rows} unsaved={false} />);
    const editor = editorOf();

    editor.focus();
    fireEvent.compositionStart(editor);
    scrollTo(60);
    expect(editorOf()).toBe(editor);
    expect(document.activeElement).toBe(editor);
    expect(renderedRows()).toEqual([2, ...span(50, 79)]);

    fireEvent.compositionEnd(editor);
    scrollTo(61);
    expect(renderedRows()).toEqual(span(51, 80));
  });

  it('stays in its own grid only', () => {
    render(
      <>
        <Grid data={rows} name='edited' />
        <Grid data={rows} name='other' />
      </>
    );
    within(screen.getByTestId('edited')).getByRole('textbox').focus();
    scrollTo(60, 'other');
    expect(renderedRows('other')).toEqual(span(50, 79));
  });
});
