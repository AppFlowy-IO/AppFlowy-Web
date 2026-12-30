import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ReactNode } from 'react';

import { View, ViewLayout } from '@/application/types';
import { getPlatform } from '@/utils/platform';

import { Title } from '../Title';

const mockUpdateCell = jest.fn();
let mockReadOnly = true;
let mockEditorUnavailable = false;
let mockWorkspaceId = 'workspace-1';
let mockCrumbs: View[] | undefined;

jest.mock('@/application/database-yjs', () => ({
  RowMetaKey: { IconId: 'icon_id', CoverId: 'cover_id' },
  useDatabaseContext: () => ({ workspaceId: mockWorkspaceId }),
  useReadOnly: () => mockReadOnly,
}));
jest.mock('@/application/database-yjs/dispatch', () => ({
  useUpdateCellDispatch: () => mockUpdateCell,
  useUpdateRowMetaDispatch: () => jest.fn(),
}));
jest.mock('@/components/_shared/cutsom-icon', () => ({
  CustomIconPopover: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('@/components/view-meta/AddIconCover', () => ({
  __esModule: true,
  default: ({ children }: { children?: ReactNode }) => <div data-testid='actions'>{children}</div>,
}));
jest.mock('@/components/app/app.hooks', () => ({ useBreadcrumb: () => mockCrumbs }));
jest.mock('@/utils/platform', () => ({ getPlatform: jest.fn(() => ({ isMobile: false })) }));
jest.mock('@/components/page-verification/PageVerificationControl', () => ({
  PageVerificationControl: ({ displayMode = 'all', readOnly }: { displayMode?: string; readOnly?: boolean }) => (
    <button data-testid='verification'>
      {displayMode}
      {readOnly && ' read-only'}
    </button>
  ),
}));
jest.mock('@/components/database/components/cell/text/rich-text/RichTextCellDocument', () => ({
  __esModule: true,
  default: () => null,
}));
// A stand-in for the editor that can also fail to render: the title then
// falls back to its plain-text editor.
jest.mock('@/components/database/components/cell/text/rich-text/load', () => ({
  RichTextCellEditor: ({ value }: { value: string }) => {
    if (mockEditorUnavailable) throw new Error('Failed to fetch dynamically imported module');
    // Like Slate's initialValue, an uncontrolled input owns its draft for
    // its mount lifetime and does not reset it on a prop update.
    return <input data-testid='rich-title-editor' defaultValue={value} />;
  },
}));

beforeEach(() => {
  mockUpdateCell.mockReset();
  mockReadOnly = true;
  mockEditorUnavailable = false;
  mockWorkspaceId = 'workspace-1';
  mockCrumbs = undefined;
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('editable row title', () => {
  beforeEach(() => {
    mockReadOnly = false;
  });

  it('edits with the rich editor', () => {
    render(<Title rowId='row-1' fieldId='field-1' name='My row' hasCover={false} />);

    expect(screen.getByTestId('rich-title-editor')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Row title' })).toBeNull();
  });

  it.each(['row', 'field', 'workspace'])('starts a fresh title session when the %s changes', (identity) => {
    const props = { rowId: 'row-1', fieldId: 'field-1', name: 'First row', hasCover: false };
    const { rerender } = render(<Title {...props} />);
    const first = screen.getByTestId<HTMLInputElement>('rich-title-editor');

    fireEvent.change(first, { target: { value: 'Local draft' } });
    rerender(<Title {...props} name='Updated remotely' />);
    expect(screen.getByTestId<HTMLInputElement>('rich-title-editor').value).toBe('Local draft');

    if (identity === 'workspace') mockWorkspaceId = 'workspace-2';
    rerender(
      <Title
        {...props}
        rowId={identity === 'row' ? 'row-2' : props.rowId}
        fieldId={identity === 'field' ? 'field-2' : props.fieldId}
        name='Second row'
      />
    );

    expect(screen.getByTestId<HTMLInputElement>('rich-title-editor').value).toBe('Second row');
    expect(first.isConnected).toBe(false);
  });

  it('edits as plain text, without taking the focus, when the rich editor cannot be loaded', () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockEditorUnavailable = true;
    const onEdited = jest.fn();

    render(<Title rowId='row-1' fieldId='field-1' name='My row' hasCover={false} onEdited={onEdited} />);

    const textarea = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Row title' });

    expect(textarea.getAttribute('data-testid')).toBe('row-title-input');
    expect(textarea.value).toBe('My row');
    expect(document.activeElement).not.toBe(textarea);

    fireEvent.change(textarea, { target: { value: 'My row!' } });
    expect(mockUpdateCell).toHaveBeenCalledWith('My row!');
    expect(onEdited).toHaveBeenCalledWith('My row!');
  });

  it("edits a row template's name as plain text, focused", () => {
    render(<Title rowId='row-1' fieldId='field-1' name='Template' hasCover={false} templateStyle />);

    const textarea = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Template name' });

    expect(document.activeElement).toBe(textarea);
    expect(screen.queryByTestId('rich-title-editor')).toBeNull();

    fireEvent.change(textarea, { target: { value: 'Template 2' } });
    expect(mockUpdateCell).toHaveBeenCalledWith('Template 2');
  });
});

describe('read-only row title', () => {
  it('leaves no room below a cover for actions that a reader does not have', () => {
    const toolbar = () => document.querySelector('.row-banner-toolbar')?.classList;

    render(<Title rowId='row-1' fieldId='field-1' name='My row' icon='🚀' hasCover />);
    expect(toolbar()?.contains('h-4')).toBe(true);

    cleanup();
    mockReadOnly = false;
    render(<Title rowId='row-1' fieldId='field-1' name='My row' icon='🚀' hasCover />);
    expect(toolbar()?.contains('h-[36px]')).toBe(true);
  });

  it("is the page's heading, named by its text", () => {
    render(<Title rowId='row-1' fieldId='field-1' name='My row' hasCover={false} />);

    const heading = screen.getByRole('heading', { level: 1, name: 'My row' });

    expect(heading.getAttribute('data-testid')).toBe('row-title-input');
    expect(heading.hasAttribute('aria-label')).toBe(false);
  });

  it('keeps its formatting inside the heading', () => {
    render(
      <Title
        rowId='row-1'
        fieldId='field-1'
        name='Big idea'
        richText={[{ insert: 'Big ' }, { insert: 'idea', attributes: { bold: true } }]}
        hasCover={false}
      />
    );

    expect(
      screen.getByRole('heading', { level: 1 }).querySelector('[data-testid="rich-text-cell-content"]')
    ).not.toBeNull();
  });
});

describe('the verification of a row', () => {
  const width = window.innerWidth;
  const show = () => render(<Title rowId='row-1' fieldId='field-1' name='My row' hasCover={false} />);
  const shown = () => screen.queryAllByTestId('verification').map((control) => control.textContent);
  const isBelowTitle = () =>
    !!(
      screen.getByTestId('row-title-input').compareDocumentPosition(screen.getByTestId('verification')) &
      Node.DOCUMENT_POSITION_FOLLOWING
    );

  /** Phones show every page read-only. */
  const openOnPhone = (database: Partial<View> = {}) => {
    jest.mocked(getPlatform).mockReturnValue({ isMobile: true } as ReturnType<typeof getPlatform>);
    window.innerWidth = 390;
    mockCrumbs = [
      { view_id: 'database', layout: ViewLayout.Grid, ...database },
      { view_id: 'row-1', layout: ViewLayout.Document },
    ] as View[];
    show();
  };

  afterEach(() => {
    jest.mocked(getPlatform).mockReturnValue({ isMobile: false } as ReturnType<typeof getPlatform>);
    window.innerWidth = width;
  });

  it('is only offered above the title in a wide window, where the bar has the status', () => {
    mockReadOnly = false;
    show();
    expect(screen.getByTestId('actions').textContent).toBe('action');
    expect(shown()).toEqual(['action']);
    cleanup();
    mockReadOnly = true;
    show();
    expect(shown()).toEqual([]);
  });

  it('is below the title of a phone, where it can be changed although the page is read-only', () => {
    openOnPhone();
    expect(shown()).toEqual(['all']);
    expect(isBelowTitle()).toBe(true);
  });

  it('only informs on a phone when the database is locked', () => {
    openOnPhone({ is_locked: true });
    expect(shown()).toEqual(['all read-only']);
  });

  it('is not part of a template', () => {
    mockReadOnly = false;
    render(<Title rowId='row-1' fieldId='field-1' name='Template' hasCover={false} templateStyle />);
    expect(shown()).toEqual([]);
  });
});
