import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { toast } from 'sonner';

import catalan from '@/@types/translations/ca-ES.json';
import english from '@/@types/translations/en.json';
import { AtomicCreationPendingError, type AtomicCreationRecord } from '@/application/atomic-creation';
import { DatabaseViewLayout, ViewLayout } from '@/application/types';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

import Layout from '../Layout';

const mockUpdateLayout = jest.fn();
const mockCheckCreation = jest.fn();
const mockGetSubscriptions = jest.fn();
const timelineRequiresPro = 'Upgrade this workspace to Pro to create a Timeline view.';
const dashboardRequiresPro = 'Upgrade this workspace to Pro to create a Dashboard view.';
let mockIsDashboardWidget = false;
let mockRequiresPro = false;
let mockSelfHosted = false;
let mockTimelineAllowed = true;
const mockCreationCalls: { enabled?: boolean; workspaceId?: string }[] = [];

jest.mock('@/application/database-yjs/context', () => ({ useDatabaseContext: () => ({
  workspaceId: 'workspace-id', getSubscriptions: mockGetSubscriptions, isDashboardWidget: mockIsDashboardWidget,
}) }));
jest.mock('@/components/app/hooks/useServerInfo', () => ({ useServerHostingMode: () => mockSelfHosted ? 'self-hosted' : 'cloud' }));
jest.mock('@/components/app/hooks/useDatabaseViewCreation', () => ({
  useDatabaseViewCreation: (options: { enabled?: boolean; workspaceId?: string }) => {
    mockCreationCalls.push(options);
    return {
      checkCreation: mockCheckCreation,
      // Timeline and Dashboard share the workspace's Pro plan check.
      getAction: (layout?: ViewLayout) => {
        if (layout === ViewLayout.Dashboard) {
          return mockRequiresPro ? { type: 'upgrade', requiresPro: true, reason: dashboardRequiresPro } : { type: 'create' };
        }

        return !mockRequiresPro && mockTimelineAllowed
          ? { type: 'create' }
          : { type: 'upgrade', requiresPro: true, reason: timelineRequiresPro };
      },
    };
  },
}));
jest.mock('sonner', () => ({ toast: { error: jest.fn() } }));
jest.mock('@/application/database-yjs', () => ({
  useDatabaseContext: () => ({
    isDashboardWidget: mockIsDashboardWidget,
    getSubscriptions: mockGetSubscriptions,
    workspaceId: 'workspace-id',
  }),
  useDatabaseViewId: () => 'view-id',
}));
jest.mock('@/application/database-yjs/dispatch', () => ({ useUpdateDatabaseLayout: () => mockUpdateLayout }));

async function openLayout(currentLayout: DatabaseViewLayout) {
  render(
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger>Settings</DropdownMenuTrigger>
      <DropdownMenuContent>
        <Layout currentLayout={currentLayout} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const trigger = await screen.findByTestId('database-layout-settings-trigger');

  fireEvent.keyDown(trigger, { key: 'ArrowRight' });
  await screen.findByTestId(`database-layout-option-${DatabaseViewLayout.Grid}`);
  return trigger;
}

describe('database Layout', () => {
  const i18n = createInstance();

  beforeAll(async () => {
    await i18n.use(initReactI18next).init({
      lng: 'en',
      fallbackLng: 'en',
      resources: { en: { translation: english }, 'ca-ES': { translation: catalan } },
    });
  });

  beforeEach(async () => {
    await i18n.changeLanguage('en');
    mockIsDashboardWidget = false;
    mockRequiresPro = false;
    mockCreationCalls.length = 0;
    mockSelfHosted = false;
    mockTimelineAllowed = true;
    jest.clearAllMocks();
    mockUpdateLayout.mockReset();
    mockCheckCreation.mockReturnValue(true);
  });

  it('shows all hosted layout choices in Catalan when the user opens Disseny', async () => {
    await i18n.changeLanguage('ca-ES');
    const trigger = await openLayout(DatabaseViewLayout.Grid);

    expect(trigger.getAttribute('aria-label')).toBe('Disseny');

    const labels = [
      [DatabaseViewLayout.Grid, 'Quadrícula'],
      [DatabaseViewLayout.Board, 'Pissarra'],
      [DatabaseViewLayout.Calendar, 'Calendari'],
      [DatabaseViewLayout.Timeline, 'Cronologia'],
      [DatabaseViewLayout.List, 'Llista'],
      [DatabaseViewLayout.Gallery, 'Galeria'],
      [DatabaseViewLayout.Feed, 'Canal'],
      [DatabaseViewLayout.Dashboard, 'Tauler'],
    ] as const;

    for (const [layout, label] of labels) {
      expect(screen.getByRole('menuitem', { name: label })).toBe(screen.getByTestId(`database-layout-option-${layout}`));
    }
  });

  it('offers Dashboard and Timeline conversion by default', async () => {
    await openLayout(DatabaseViewLayout.Grid);

    expect(screen.getByTestId(`database-layout-option-${DatabaseViewLayout.Timeline}`)).toBeTruthy();
    expect(screen.getByTestId(`database-layout-option-${DatabaseViewLayout.Dashboard}`)).toBeTruthy();
  });

  it('keeps the current Timeline label and selected option without rewriting its layout', async () => {
    const trigger = await openLayout(DatabaseViewLayout.Timeline);
    const currentOption = screen.getByTestId(`database-layout-option-${DatabaseViewLayout.Timeline}`);

    expect(trigger.textContent).toContain('Timeline');
    expect(currentOption.querySelector('[data-slot="dropdown-menu-tick"]')).not.toBeNull();
    fireEvent.click(currentOption);
    expect(mockUpdateLayout).not.toHaveBeenCalled();
  });

  it('keeps the current Dashboard label and selected option', async () => {
    const trigger = await openLayout(DatabaseViewLayout.Dashboard);
    const currentOption = screen.getByTestId(`database-layout-option-${DatabaseViewLayout.Dashboard}`);

    expect(trigger.textContent).toContain('Dashboard');
    expect(currentOption.querySelector('[data-slot="dropdown-menu-tick"]')).not.toBeNull();
    fireEvent.click(currentOption);
    expect(mockUpdateLayout).not.toHaveBeenCalled();
  });

  it('allows an existing Timeline to switch to a supported layout', async () => {
    await openLayout(DatabaseViewLayout.Timeline);
    fireEvent.click(screen.getByTestId(`database-layout-option-${DatabaseViewLayout.Grid}`));

    expect(mockUpdateLayout).toHaveBeenCalledWith(DatabaseViewLayout.Grid);
  });

  it('allows Timeline conversion by default', async () => {
    await openLayout(DatabaseViewLayout.Grid);
    fireEvent.click(screen.getByTestId(`database-layout-option-${DatabaseViewLayout.Timeline}`));

    expect(mockUpdateLayout).toHaveBeenCalledWith(DatabaseViewLayout.Timeline);
  });

  it('allows Dashboard conversion by default', async () => {
    await openLayout(DatabaseViewLayout.Grid);
    const option = screen.getByTestId(`database-layout-option-${DatabaseViewLayout.Dashboard}`);

    expect(option.textContent).toContain('Dashboard');
    fireEvent.click(option);
    expect(mockUpdateLayout).toHaveBeenCalledWith(DatabaseViewLayout.Dashboard);
  });

  it.each([
    [DatabaseViewLayout.Dashboard, ViewLayout.Dashboard],
    [DatabaseViewLayout.Timeline, ViewLayout.Timeline],
  ])('rechecks access to layout %s when selected', async (layout, viewLayout) => {
    await openLayout(DatabaseViewLayout.Grid);
    mockCheckCreation.mockReturnValue(false);
    fireEvent.click(screen.getByTestId(`database-layout-option-${layout}`));

    expect(mockCheckCreation).toHaveBeenCalledWith(viewLayout);
    expect(mockUpdateLayout).not.toHaveBeenCalled();
  });

  it('awaits the asynchronous Dashboard conversion and reports when creating its copy fails', async () => {
    let rejectConversion!: (error: Error) => void;

    // Converting creates the view's owned copy on the server first (WP05 §1.6).
    mockUpdateLayout.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectConversion = reject;
        })
    );
    await openLayout(DatabaseViewLayout.Grid);
    fireEvent.click(screen.getByTestId(`database-layout-option-${DatabaseViewLayout.Dashboard}`));

    expect(mockUpdateLayout).toHaveBeenCalledWith(DatabaseViewLayout.Dashboard);
    expect(toast.error).not.toHaveBeenCalled();
    rejectConversion(new Error('Upgrade to Pro'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to change view layout'));
    expect(mockUpdateLayout).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['why the server refused the copy for a new Dashboard', { code: 1008, message: 'invalid view' }, "This request isn't valid."],
    ['that the copy may still come after a lost reply', new Error('Network Error'),
      'Creation is pending. Retry the original request to finish.'],
  ])('says %s', async (_what, cause, message) => {
    const record = { id: 'journal', requestId: 'request', state: 'pending' } as AtomicCreationRecord;

    mockUpdateLayout.mockRejectedValueOnce(new AtomicCreationPendingError(record, cause));
    await openLayout(DatabaseViewLayout.Grid);
    fireEvent.click(screen.getByTestId(`database-layout-option-${DatabaseViewLayout.Dashboard}`));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it('reports nothing when the asynchronous Dashboard conversion succeeds', async () => {
    let resolveConversion!: () => void;
    const settled = new Promise<void>((resolve) => {
      mockUpdateLayout.mockImplementationOnce(
        () =>
          new Promise<void>((resolveLayout) => {
            resolveConversion = () => {
              resolveLayout();
              resolve();
            };
          })
      );
    });

    await openLayout(DatabaseViewLayout.Grid);
    fireEvent.click(screen.getByTestId(`database-layout-option-${DatabaseViewLayout.Dashboard}`));
    resolveConversion();
    await settled;
    await waitFor(() => expect(mockUpdateLayout).toHaveBeenCalledWith(DatabaseViewLayout.Dashboard));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('never offers the Dashboard layout inside a dashboard widget', async () => {
    mockIsDashboardWidget = true;
    await openLayout(DatabaseViewLayout.Grid);

    expect(screen.queryByTestId(`database-layout-option-${DatabaseViewLayout.Dashboard}`)).toBeNull();
    expect(screen.getByTestId(`database-layout-option-${DatabaseViewLayout.Timeline}`)).toBeTruthy();
  });

  it('checks the workspace plan only while the layout menu is open', async () => {
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>Settings</DropdownMenuTrigger>
        <DropdownMenuContent>
          <Layout currentLayout={DatabaseViewLayout.Grid} />
        </DropdownMenuContent>
      </DropdownMenu>
    );
    await screen.findByTestId('database-layout-settings-trigger');

    expect(mockCreationCalls.every(({ enabled }) => enabled === false)).toBe(true);
    fireEvent.keyDown(screen.getByTestId('database-layout-settings-trigger'), { key: 'ArrowRight' });
    await screen.findByTestId(`database-layout-option-${DatabaseViewLayout.Grid}`);
    expect(mockCreationCalls.at(-1)).toEqual({ workspaceId: 'workspace-id', getSubscriptions: mockGetSubscriptions, enabled: true });
  });

  it.each([
    [DatabaseViewLayout.Timeline, timelineRequiresPro],
    [DatabaseViewLayout.Dashboard, dashboardRequiresPro],
  ])('greys out conversion to layout %s with the Pro reason in a Free workspace', async (layout, message) => {
    mockRequiresPro = true;
    await openLayout(DatabaseViewLayout.Grid);
    const option = screen.getByTestId(`database-layout-option-${layout}`);

    expect(option.getAttribute('aria-disabled')).toBe('true');
    expect(Boolean(within(option).queryByLabelText('Pro'))).toBe(layout === DatabaseViewLayout.Dashboard);
    // The disabled item ignores pointer events; its wrapper must receive hover.
    fireEvent.pointerMove(option.parentElement!, { pointerType: 'mouse' });
    await waitFor(() => expect(screen.getByRole('tooltip').textContent).toBe(message));
    fireEvent.click(option);
    expect(mockUpdateLayout).not.toHaveBeenCalled();
  });

  it.each([DatabaseViewLayout.Timeline, DatabaseViewLayout.Dashboard])(
    'preserves the layout %s item while its plan reason clears',
    async (layout) => {
      mockRequiresPro = true;
      const menu = (
        <DropdownMenu defaultOpen>
          <DropdownMenuTrigger>Settings</DropdownMenuTrigger>
          <DropdownMenuContent>
            <Layout currentLayout={DatabaseViewLayout.Grid} />
          </DropdownMenuContent>
        </DropdownMenu>
      );
      const { rerender } = render(menu);

      fireEvent.keyDown(await screen.findByTestId('database-layout-settings-trigger'), { key: 'ArrowRight' });
      const item = await screen.findByTestId(`database-layout-option-${layout}`);

      expect(item.getAttribute('aria-disabled')).toBe('true');
      mockRequiresPro = false;
      rerender(
        <DropdownMenu defaultOpen>
          <DropdownMenuTrigger>Settings</DropdownMenuTrigger>
          <DropdownMenuContent>
            <Layout currentLayout={DatabaseViewLayout.Grid} />
          </DropdownMenuContent>
        </DropdownMenu>
      );
      expect(screen.getByTestId(`database-layout-option-${layout}`)).toBe(item);
      expect(item.hasAttribute('data-disabled')).toBe(false);
      expect(within(item).queryByLabelText('Pro')).toBeNull();
    }
  );

  it('keeps the current Pro layout and other conversions available in a Free workspace', async () => {
    mockRequiresPro = true;
    await openLayout(DatabaseViewLayout.Dashboard);

    const current = screen.getByTestId(`database-layout-option-${DatabaseViewLayout.Dashboard}`);

    expect(current.hasAttribute('data-disabled')).toBe(false);
    expect(within(current).queryByLabelText('Pro')).toBeNull();
    expect(
      screen.getByTestId(`database-layout-option-${DatabaseViewLayout.Timeline}`).getAttribute('aria-disabled')
    ).toBe('true');
    fireEvent.click(screen.getByTestId(`database-layout-option-${DatabaseViewLayout.Board}`));
    expect(mockUpdateLayout).toHaveBeenCalledWith(DatabaseViewLayout.Board);
  });

  it('hides hosted Form and Chart conversion while preserving other layout choices', async () => {
    await openLayout(DatabaseViewLayout.Grid);
    expect(screen.queryByTestId(`database-layout-option-${DatabaseViewLayout.Chart}`)).toBeNull();
    expect(screen.queryByTestId(`database-layout-option-${DatabaseViewLayout.Form}`)).toBeNull();
  });

  it('keeps an existing hosted Chart selected without creating another Chart', async () => {
    const trigger = await openLayout(DatabaseViewLayout.Chart);

    expect(trigger.textContent).toContain('Chart');
    fireEvent.click(screen.getByTestId(`database-layout-option-${DatabaseViewLayout.Chart}`));
    expect(mockUpdateLayout).not.toHaveBeenCalled();
  });

  it('blocks Timeline conversion when creation requires Pro', async () => {
    mockTimelineAllowed = false;
    await openLayout(DatabaseViewLayout.Grid);
    const timeline = screen.getByTestId(`database-layout-option-${DatabaseViewLayout.Timeline}`);

    expect(timeline.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(timeline);
    expect(mockUpdateLayout).not.toHaveBeenCalled();
  });

  it.each([DatabaseViewLayout.Form, DatabaseViewLayout.Chart])('allows self-hosted conversion to %s', async (layout) => {
    mockSelfHosted = true;
    await openLayout(DatabaseViewLayout.Grid);
    fireEvent.click(screen.getByTestId(`database-layout-option-${layout}`));
    expect(mockUpdateLayout).toHaveBeenCalledWith(layout);
  });

  describe('in a mobile context (a 390px window)', () => {
    const initialWidth = window.innerWidth;

    beforeEach(() => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 390 });
    });

    afterEach(() => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: initialWidth });
    });

    it('offers no Dashboard conversion', async () => {
      await openLayout(DatabaseViewLayout.Grid);

      expect(screen.queryByTestId(`database-layout-option-${DatabaseViewLayout.Dashboard}`)).toBeNull();
      expect(screen.getByTestId(`database-layout-option-${DatabaseViewLayout.Timeline}`)).toBeTruthy();
      expect(screen.getByTestId(`database-layout-option-${DatabaseViewLayout.Board}`)).toBeTruthy();
    });

    it('still reads Dashboard for a Dashboard view', async () => {
      const trigger = await openLayout(DatabaseViewLayout.Dashboard);
      const currentOption = screen.getByTestId(`database-layout-option-${DatabaseViewLayout.Dashboard}`);

      expect(trigger.textContent).toContain('Dashboard');
      expect(currentOption.querySelector('[data-slot="dropdown-menu-tick"]')).not.toBeNull();
    });
  });
});
