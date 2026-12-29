import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { SelectOptionColor } from '@/application/database-yjs/fields/select-option/select_option.type';
import { SubscriptionInterval, SubscriptionPlan } from '@/application/types';
import OptionMenu from '@/components/database/components/property/select/OptionMenu';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { TooltipProvider } from '@/components/ui/tooltip';

const mockUpdate = jest.fn();
const mockGetSubscriptions = jest.fn();
let mockWorkspaceId = 'recruiting';
let mockAccount = 'account-a';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/database-yjs', () => ({
  ...jest.requireActual('@/application/database-yjs/fields/select-option/select_option.type'),
  useDatabaseContext: () => ({ workspaceId: mockWorkspaceId, getSubscriptions: mockGetSubscriptions }),
}));
jest.mock('@/application/database-yjs/dispatch', () => ({
  useDeleteSelectOption: () => jest.fn(),
  useUpdateSelectOption: () => mockUpdate,
}));
jest.mock('@/components/main/app.hooks', () => ({ useAuthenticatedUserIdOptional: () => mockAccount }));
jest.mock('@/components/app/hooks/useServerInfo', () => ({
  useServerHostingMode: () => 'cloud',
  useServerInfoState: () => ({ status: 'available' }),
}));

function menu(name: string, open = true) {
  return (
    <TooltipProvider>
      <OptionMenu
        fieldId='stage'
        onOpenChange={jest.fn()}
        open={open}
        option={{ id: 'interview', name, color: SelectOptionColor.OptionColor4 }}
      />
    </TooltipProvider>
  );
}

describe('select option edits', () => {
  beforeEach(() => {
    mockUpdate.mockClear();
    mockGetSubscriptions.mockReset().mockResolvedValue([]);
    mockWorkspaceId = 'recruiting';
    mockAccount = 'account-a';
  });

  it('loads the palette plan only for an open option editor and shares it within the current account and workspace', async () => {
    mockWorkspaceId = 'hiring';
    mockGetSubscriptions.mockResolvedValueOnce([
      { currency: 'USD', plan: SubscriptionPlan.Pro, price_cents: 1000, recurring_interval: SubscriptionInterval.Month },
    ]);
    const choices = (active?: number) => (
      <TooltipProvider>
        {Array.from({ length: 10 }, (_, index) => (
          <OptionMenu
            key={index}
            fieldId='stage'
            onOpenChange={jest.fn()}
            open={index === active}
            option={{ id: String(index), name: String(index), color: SelectOptionColor.OptionColor4 }}
          />
        ))}
      </TooltipProvider>
    );

    const { rerender } = render(choices());

    expect(mockGetSubscriptions).not.toHaveBeenCalled();
    await act(async () => rerender(choices(0)));
    expect(mockGetSubscriptions).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('button')).toHaveLength(20);

    await act(async () => rerender(choices(1)));
    expect(mockGetSubscriptions).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('button')).toHaveLength(20);

    mockAccount = 'account-b';
    await act(async () => rerender(choices(1)));
    expect(mockGetSubscriptions).toHaveBeenCalledTimes(2);
    expect(screen.getAllByRole('button')).toHaveLength(10);

    mockWorkspaceId = 'interviews';
    await act(async () => rerender(choices(1)));
    expect(mockGetSubscriptions).toHaveBeenCalledTimes(3);
    expect(screen.getAllByRole('button')).toHaveLength(10);
  });

  it('selects a nested option name immediately and preserves the caret on rerender', async () => {
    const propertyMenu = (open: boolean) => (
      <DropdownMenu open>
        <DropdownMenuTrigger>Stage</DropdownMenuTrigger>
        <DropdownMenuContent>{menu('Interview', open)}</DropdownMenuContent>
      </DropdownMenu>
    );

    const { rerender } = render(propertyMenu(false));

    await act(async () => rerender(propertyMenu(true)));
    const input = screen.getByRole<HTMLInputElement>('textbox');

    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, input.value.length]);
    input.setSelectionRange(3, 3);
    await act(async () => rerender(propertyMenu(true)));
    expect([input.selectionStart, input.selectionEnd]).toEqual([3, 3]);
  });

  it('saves a draft when another option is clicked before the input blurs', async () => {
    render(menu('Interview'));
    const input = screen.getByRole('textbox');

    await waitFor(() => expect(document.activeElement).toBe(input));
    fireEvent.change(input, { target: { value: 'Phone interview' } });
    fireEvent.pointerDown(document.body);
    expect(mockUpdate).toHaveBeenCalledWith('interview', { name: 'Phone interview' });
  });

  it('uses the latest name on reopen and follows peer renames until the user types', async () => {
    const { rerender } = render(menu('Interview', false));

    await act(async () => rerender(menu('Panel review')));
    const input = screen.getByRole<HTMLInputElement>('textbox');

    expect(input.value).toBe('Panel review');
    rerender(menu('Final round'));
    expect(input.value).toBe('Final round');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('changes only the color after another editor renames an option', async () => {
    const { rerender } = render(menu('Interview'));

    await act(async () => rerender(menu('Panel review')));
    fireEvent.blur(screen.getByRole('textbox'));
    fireEvent.click(screen.getAllByRole('button')[0]);
    expect(mockUpdate.mock.calls).toEqual([['interview', { color: SelectOptionColor.OptionColor1 }]]);
  });
});
