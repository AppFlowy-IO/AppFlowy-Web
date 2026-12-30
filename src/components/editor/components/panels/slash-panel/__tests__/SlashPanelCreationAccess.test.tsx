import EventEmitter from 'events';

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { createEditor, Descendant } from 'slate';
import { Editable, Slate, withReact } from 'slate-react';

import { Role, SubscriptionPlan, ViewLayout, Workspace } from '@/application/types';
import { AppEventEmitter, AppEventEmitterContext } from '@/components/app/contexts/AppEventEmitterContext';
import { AuthInternalContext } from '@/components/app/contexts/AuthInternalContext';
import { PanelType } from '@/components/editor/components/panels/PanelsContext';

import { SlashPanel } from '../SlashPanel';

const memberRequiresPro = 'databaseViewCreation.askOwner';
const ownerTimelineUpgrade = 'databaseViewCreation.upgradeTimeline';
const ownerDashboardUpgrade = 'databaseViewCreation.upgradeDashboard';
const mockGetSubscriptions = jest.fn();
const mockAddPage = jest.fn();
const mockCreateDatabaseView = jest.fn();
const mockClosePanel = jest.fn();
const mockRemoveContent = jest.fn();
// Stable references: the MUI Popover re-positions whenever its anchor object changes.
const mockPanelContext = {
  isPanelOpen: (type: PanelType) => type === PanelType.Slash,
  panelPosition: { top: 0, left: 0 },
  closePanel: mockClosePanel,
  searchText: '',
  removeContent: mockRemoveContent,
  openPanel: jest.fn(),
};
const mockEditorContext = {
  workspaceId: 'workspace-id',
  viewId: 'document-id',
  addPage: mockAddPage,
  createDatabaseView: mockCreateDatabaseView,
  getSubscriptions: mockGetSubscriptions,
};
const mockAIWriter = { askAIAnything: jest.fn(), continueWriting: jest.fn() };
const mockPopoverContext = { openPopover: jest.fn() };
const mockQuota = jest.fn();
const emitter: AppEventEmitter = new EventEmitter();

emitter.webSocketReadyState = 1;
let workspaceSequence = 0;
let mockSelfHosted = false;
let mockMobileContext = false;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key }),
}));
jest.mock('@/components/_shared/notify', () => ({ notify: { error: jest.fn(), success: jest.fn() } }));
jest.mock('sonner', () => ({ toast: { error: jest.fn() } }));
jest.mock('@/application/services/js-services/http/workspace-api', () => ({
  getDatabaseViewCreationStatus: (...args: unknown[]) => mockQuota(...args),
}));
jest.mock('@/components/app/hooks/useServerInfo', () => ({
  ...jest.requireActual('@/components/app/hooks/useServerInfo'),
  useServerHostingMode: () => (mockSelfHosted ? 'self-hosted' : 'cloud'),
}));
jest.mock('@/components/_shared/hooks/useMobileContext', () => ({
  ...jest.requireActual('@/components/_shared/hooks/useMobileContext'),
  useMobileContext: () => mockMobileContext,
}));
jest.mock('@/components/app/app.hooks', () => ({ useAIEnabled: () => false }));
jest.mock('@/components/chat', () => ({ useAIWriter: () => mockAIWriter }));
jest.mock('@/components/editor/components/block-popover/BlockPopoverContext', () => ({
  usePopoverContext: () => mockPopoverContext,
}));
jest.mock('@/components/editor/components/panels/Panels.hooks', () => ({ usePanelContext: () => mockPanelContext }));
jest.mock('@/components/editor/EditorContext', () => ({ useEditorContext: () => mockEditorContext }));

const initialValue: Descendant[] = [{ type: 'paragraph', children: [{ text: '' }] } as Descendant];

const setEmojiPosition = jest.fn();

function LocationProbe() {
  return <output data-testid='search'>{useLocation().search}</output>;
}

function SlashPanelHarness({ role = Role.Member }: { role?: Role }) {
  // Selecting an option flushes pending Yjs changes before running it.
  const [editor] = useState(() => Object.assign(withReact(createEditor()), { flushLocalChanges: jest.fn() }));

  const { workspaceId } = mockEditorContext;
  const workspace = { id: workspaceId, role } as Workspace;

  return (
    <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
      <LocationProbe />
      <AuthInternalContext.Provider
        value={{
          isAuthenticated: true,
          currentWorkspaceId: workspaceId,
          onChangeWorkspace: jest.fn(),
          userWorkspaceInfo: { userId: 'user', selectedWorkspace: workspace, workspaces: [workspace] },
        }}
      >
        <AppEventEmitterContext.Provider value={emitter}>
          <Slate editor={editor} initialValue={initialValue}>
            <Editable data-testid='editor' />
            <SlashPanel setEmojiPosition={setEmojiPosition} />
          </Slate>
        </AppEventEmitterContext.Provider>
      </AuthInternalContext.Provider>
    </MemoryRouter>
  );
}

const gatedOptions = [
  ['timeline', ownerTimelineUpgrade, false],
  ['linkedTimeline', ownerTimelineUpgrade, false],
  ['dashboard', ownerDashboardUpgrade, true],
  ['fullPageDashboard', ownerDashboardUpgrade, true],
  ['linkedDashboard', ownerDashboardUpgrade, true],
] as const;

describe('SlashPanel Timeline and Dashboard creation access', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockEditorContext.workspaceId = `slash-menu-${++workspaceSequence}`;
    mockSelfHosted = false;
    mockGetSubscriptions.mockResolvedValue([]);
    mockQuota.mockResolvedValue({ can_create_chart: true, can_create_form: true });
    mockMobileContext = false;
    mockPanelContext.searchText = '';
  });

  it('checks the workspace plan while the menu is open', async () => {
    render(<SlashPanelHarness />);

    await waitFor(() => expect(mockGetSubscriptions).toHaveBeenCalledTimes(1));
    expect(mockQuota).toHaveBeenCalledWith(mockEditorContext.workspaceId);
  });

  it.each(gatedOptions)('greys out %s for a Free member with the ask-owner reason as its tooltip', async (key, _message, showMemberCrown) => {
    render(<SlashPanelHarness />);
    const option = screen.getByTestId(`slash-menu-${key}`);

    expect(option.getAttribute('aria-disabled')).toBe('true');
    // The shared admission path keeps clicks actionable so it can explain the
    // denial and refresh status, for Dashboard as for Timeline.
    expect(option.hasAttribute('disabled')).toBe(false);
    fireEvent.pointerMove(option.parentElement!, { pointerType: 'mouse' });
    await waitFor(() => expect(screen.getByRole('tooltip').textContent).toBe(memberRequiresPro));
    expect(Boolean(within(option).queryByLabelText('Pro'))).toBe(showMemberCrown);
    await act(async () => { fireEvent.click(option); });
    expect(toast.error).toHaveBeenCalledWith(memberRequiresPro);
    expect(screen.getByTestId('search').textContent).toBe('');
    expect(mockClosePanel).not.toHaveBeenCalled();
    expect(mockAddPage).not.toHaveBeenCalled();
    expect(mockCreateDatabaseView).not.toHaveBeenCalled();
  });

  it.each(gatedOptions)('shows the Pro crown on %s for a Free owner, with the upgrade reason', async (key, message) => {
    render(<SlashPanelHarness role={Role.Owner} />);
    const option = screen.getByTestId(`slash-menu-${key}`);

    expect(await within(option).findByLabelText('Pro')).toBeTruthy();
    expect(option.getAttribute('aria-disabled')).toBe('false');
    fireEvent.pointerMove(option.parentElement!, { pointerType: 'mouse' });
    expect((await screen.findByRole('tooltip')).textContent).toBe(message);
    await act(async () => { fireEvent.click(option); });
    expect(screen.getByTestId('search').textContent).toBe('?action=change_plan');
    expect(mockClosePanel).toHaveBeenCalledTimes(1);
    expect(mockRemoveContent).not.toHaveBeenCalled();
    expect(mockAddPage).not.toHaveBeenCalled();
    expect(mockCreateDatabaseView).not.toHaveBeenCalled();
  });

  it('keeps other database commands available in a Free workspace', async () => {
    render(<SlashPanelHarness />);
    await within(screen.getByTestId('slash-menu-dashboard')).findByLabelText('Pro');

    expect(screen.getByTestId('slash-menu-grid').hasAttribute('disabled')).toBe(false);
    expect(screen.getByTestId('slash-menu-list').hasAttribute('disabled')).toBe(false);
  });

  it('keeps the slash text when Enter picks a refused Dashboard', async () => {
    mockPanelContext.searchText = 'dashboard';
    render(<SlashPanelHarness />);
    await within(screen.getByTestId('slash-menu-dashboard')).findByLabelText('Pro');

    await act(async () => { fireEvent.keyDown(screen.getByTestId('editor'), { key: 'Enter' }); });

    expect(toast.error).toHaveBeenCalledWith(memberRequiresPro);
    expect(mockClosePanel).not.toHaveBeenCalled();
    expect(mockRemoveContent).not.toHaveBeenCalled();
    expect(mockAddPage).not.toHaveBeenCalled();
  });

  it.each(['self-hosted', SubscriptionPlan.Pro, SubscriptionPlan.Team])('enables all Dashboard commands without crowns on %s', async (plan) => {
    mockSelfHosted = plan === 'self-hosted';
    if (!mockSelfHosted) mockGetSubscriptions.mockResolvedValue([{ plan }]);
    render(<SlashPanelHarness />);

    await waitFor(() => expect(screen.getByTestId('slash-menu-dashboard').getAttribute('aria-disabled')).toBe('false'));
    for (const [key] of gatedOptions) {
      const option = screen.getByTestId(`slash-menu-${key}`);

      expect(option.getAttribute('aria-disabled')).toBe('false');
      expect(within(option).queryByLabelText('Pro')).toBeNull();
    }

    if (mockSelfHosted) {
      expect(mockQuota).not.toHaveBeenCalled();
      expect(mockGetSubscriptions).not.toHaveBeenCalled();
    }

    fireEvent.click(screen.getByTestId('slash-menu-timeline'));
    expect(mockClosePanel).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(mockAddPage).toHaveBeenCalledWith('document-id', expect.objectContaining({ layout: ViewLayout.Timeline }))
    );
  });

  describe('in a mobile context (dashboards are view-only there)', () => {
    beforeEach(() => {
      mockMobileContext = true;
      mockGetSubscriptions.mockResolvedValue([{ plan: SubscriptionPlan.Pro }]);
    });

    it('offers no Dashboard command, like the tab "+" menu and the layout switcher', async () => {
      render(<SlashPanelHarness />);
      await waitFor(() => expect(screen.getByTestId('slash-menu-timeline').getAttribute('aria-disabled')).toBe('false'));

      expect(screen.queryByTestId('slash-menu-dashboard')).toBeNull();
      expect(screen.queryByTestId('slash-menu-fullPageDashboard')).toBeNull();
      expect(screen.queryByTestId('slash-menu-linkedDashboard')).toBeNull();
      // Every other database command is still there.
      expect(screen.getByTestId('slash-menu-grid')).toBeTruthy();
      expect(screen.getByTestId('slash-menu-timeline').hasAttribute('disabled')).toBe(false);
      expect(screen.getByTestId('slash-menu-linkedTimeline')).toBeTruthy();
    });

    it('creates no dashboard when "/dashboard" is typed and Enter is pressed', () => {
      mockPanelContext.searchText = 'dashboard';
      render(<SlashPanelHarness />);

      fireEvent.keyDown(screen.getByTestId('editor'), { key: 'Enter' });

      expect(mockAddPage).not.toHaveBeenCalled();
      expect(mockCreateDatabaseView).not.toHaveBeenCalled();
    });
  });
});
