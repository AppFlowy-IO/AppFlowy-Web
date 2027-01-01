import { act, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useContext, useState, type ReactNode } from 'react';
import * as Y from 'yjs';

import { AccessLevel, Types, ViewLayout, type View } from '@/application/types';
import type { PagePreviewOptions } from '@/components/app/contexts/AppNavigationContext';
import type { SetPanelSearch } from '@/components/app/hooks/usePanelSearch';
import ViewModal from '@/components/app/ViewModal';
import { TitleAutoFocusContext } from '@/components/view-meta/TitleAutoFocusContext';

const viewId = '00000000-0000-4000-8000-000000000001';
const otherTabId = '00000000-0000-4000-8000-000000000002';
const mockToView = jest.fn();
const mockNoop = jest.fn();
let mockLayout = ViewLayout.Document;
let mockDoc: Y.Doc;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/services/domains', () => ({
  ViewService: { get: jest.fn() },
  WorkspaceService: { searchMentions: jest.fn() },
}));
jest.mock('@/application/services/js-services/http', () => ({ getAxiosInstance: () => null }));
jest.mock('@/components/app/app.hooks', () => ({
  useAppOperations: () => ({
    toView: mockToView,
    loadView: async () => mockDoc,
    bindViewSync: mockNoop,
    loadViewMeta: mockNoop,
  }),
  useAppOutline: () => mockOutline(),
  useCurrentWorkspaceId: () => 'workspace-id',
  useEventEmitter: () => undefined,
  useGetMentionUser: () => mockNoop,
  useLoadDatabaseRelations: () => mockNoop,
  useLoadViews: () => mockNoop,
  useOpenPageModal: () => mockNoop,
  useScheduleDeferredCleanup: () => mockNoop,
  useSetOpenPageModalEffectiveViewId: () => mockNoop,
}));
jest.mock('@/components/app/hooks/useViewObjectPermission', () => ({
  ...jest.requireActual('@/components/app/hooks/useViewObjectPermission'),
  useViewObjectPermission: () => mockPermission,
}));
jest.mock('@/components/app/hooks/useViewOperations', () => ({
  getViewCanCommentStatus: () => true,
  getViewCanWriteStatus: () => true,
  useViewOperations: () => ({ getViewReadOnlyStatus: () => false }),
}));
jest.mock('@/components/main/app.hooks', () => ({ useCurrentUser: () => ({ email: 'user@example.com' }) }));
jest.mock('@/components/document', () => ({ Document: () => <MockPage /> }));
jest.mock('@/components/app/DatabaseView', () => ({
  __esModule: true,
  default: ({ panelSearch, setPanelSearch, onCloseRowPeek }: {
    panelSearch?: URLSearchParams;
    setPanelSearch?: SetPanelSearch;
    onCloseRowPeek?: () => void;
  }) => (
    <MockPage>
      {onCloseRowPeek && <button onClick={onCloseRowPeek}>Close row peek</button>}
      <output data-testid='panel-search'>{panelSearch?.toString()}</output>
      <button
        onClick={() =>
          setPanelSearch?.((search) => {
            search.set('v', '00000000-0000-4000-8000-000000000002');
            search.delete('r');
            return search;
          })
        }
      >
        Other tab
      </button>
    </MockPage>
  ),
}));
jest.mock('@/components/app/header/MoreActions', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/app/view-actions/MovePagePopover', () => ({
  __esModule: true,
  default: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('@/components/_shared/view-icon/SpaceIcon', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/app/share/ShareButton', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/app/header/Users', () => ({ Users: () => null }));
jest.mock('@/components/error/RecordNotFound', () => ({ __esModule: true, default: () => null }));

const mockPermission = {
  object_id: viewId,
  collab_type: Types.Document,
  governing_view_id: viewId,
  access_level: AccessLevel.FullAccess,
  can_read: true,
  can_write: true,
  can_comment: true,
  can_share: true,
};

function mockOutline(): View[] {
  return [
    {
      view_id: viewId,
      name: 'Cited page',
      icon: null,
      layout: mockLayout,
      extra: null,
      children: [],
      is_published: false,
      is_private: false,
    },
  ];
}

function MockPage({ children }: { children?: ReactNode }) {
  const titleTakesCursor = useContext(TitleAutoFocusContext);

  return (
    <div data-testid='page' data-title-takes-cursor={titleTakesCursor}>
      <input aria-label='Title' />
      {children}
    </div>
  );
}

/** A chat whose "Cite" buttons open the panel the way an answer's sources do. */
function Chat({ rowId }: { rowId?: string }) {
  const [options, setOptions] = useState<PagePreviewOptions>();

  return (
    <>
      <button onClick={() => setOptions({ placement: 'side', ...(rowId && { rowId }) })}>Cite</button>
      <ViewModal viewId={viewId} open={!!options} previewOptions={options} onClose={() => setOptions(undefined)} />
    </>
  );
}

async function cite() {
  const button = screen.getByRole('button', { name: 'Cite' });

  button.focus();
  await act(async () => {
    fireEvent.click(button);
  });
  return screen.findByTestId('chat-source-panel');
}

function pressEscape(target: HTMLElement, composing?: 'isComposing' | 'keyCode') {
  const event = createEvent.keyDown(target, {
    key: 'Escape',
    keyCode: composing === 'keyCode' ? 229 : 27,
    isComposing: composing === 'isComposing',
  });

  fireEvent(target, event);
}

describe('a source opened beside a chat', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockLayout = ViewLayout.Document;
    mockDoc = new Y.Doc({ guid: 'cited-document' });
  });

  it('keeps the cursor out of the cited page’s title', async () => {
    render(<Chat />);
    const panel = await cite();

    expect((await screen.findByTestId('page')).getAttribute('data-title-takes-cursor')).toBe('false');
    expect(document.activeElement).toBe(panel);
  });

  it('lets an ordinary page dialog place the cursor in the title', async () => {
    render(<ViewModal viewId={viewId} open onClose={mockNoop} />);

    expect((await screen.findByTestId('page')).getAttribute('data-title-takes-cursor')).toBe('true');
  });

  it('keeps a pending meeting row dismissible without flashing a second page panel', () => {
    mockLayout = ViewLayout.Grid;
    const close = jest.fn();

    const { unmount } = render(
      <ViewModal
        viewId={viewId}
        open
        onClose={close}
        previewOptions={{ placement: 'side', rowId: 'meeting-row', rowPeek: true }}
      />
    );

    expect(screen.queryByTestId('chat-source-panel')).toBeNull();
    expect(screen.getByRole('button', { name: 'button.close' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(close).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('gives Grid the meeting row and close action without a second page panel', async () => {
    mockLayout = ViewLayout.Grid;
    const close = jest.fn();

    render(<ViewModal viewId={viewId} open onClose={close}
      previewOptions={{ placement: 'side', rowId: 'meeting-row', rowPeek: true }} />);
    expect((await screen.findByTestId('panel-search')).textContent).toBe('r=meeting-row');
    expect(screen.queryByTestId('chat-source-panel')).toBeNull();
    fireEvent.click(screen.getByText('Close row peek'));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('routes Escape to a database dialog while its content loads', () => {
    mockLayout = ViewLayout.Grid;
    const onClose = jest.fn();

    render(<textarea aria-label='Document' />);
    screen.getByRole('textbox').focus();
    render(<ViewModal viewId={viewId} open onClose={onClose} />);

    expect(screen.queryByTestId('page')).toBeNull();
    pressEscape(document.activeElement as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape and returns the keyboard to the citation', async () => {
    render(<Chat />);
    const panel = await cite();

    await screen.findByTestId('page');
    pressEscape(panel);
    await waitFor(() => expect(screen.queryByTestId('chat-source-panel')).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cite' }));
  });

  it.each(['isComposing', 'keyCode'] as const)('stays open when Escape cancels composed text (%s)', async (signal) => {
    render(<Chat />);
    await cite();
    const title = await screen.findByRole('textbox', { name: 'Title' });

    pressEscape(title, signal);
    expect(screen.getByTestId('chat-source-panel')).toBeTruthy();
    // The next Escape is the reader's own.
    pressEscape(title);
    await waitFor(() => expect(screen.queryByTestId('chat-source-panel')).toBeNull());
  });

  it('opens the tab the reader moved to as a page, and returns to the cited row when it is chosen again', async () => {
    mockLayout = ViewLayout.Grid;
    render(<Chat rowId='cited-row' />);
    await cite();
    const search = await screen.findByTestId('panel-search');
    const openAsPage = () => fireEvent.click(screen.getByRole('button', { name: 'tooltip.openAsPage' }));

    expect(search.textContent).toBe('r=cited-row');
    fireEvent.click(screen.getByRole('button', { name: 'Other tab' }));
    expect(search.textContent).toBe(`v=${otherTabId}`);

    const panel = await cite();

    expect(screen.getByTestId('panel-search').textContent).toBe('r=cited-row');
    expect(document.activeElement).toBe(panel);

    fireEvent.click(screen.getByRole('button', { name: 'Other tab' }));
    await act(async () => {
      openAsPage();
    });
    expect(mockToView).toHaveBeenLastCalledWith(otherTabId, undefined);

    await cite();
    await screen.findByTestId('panel-search');
    await act(async () => {
      openAsPage();
    });
    expect(mockToView).toHaveBeenLastCalledWith(viewId, 'cited-row');
  });
});
