import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { SelectOptionColor } from '@/application/database-yjs/fields/select-option/select_option.type';
import OptionMenu from '@/components/database/components/property/select/OptionMenu';
import { TooltipProvider } from '@/components/ui/tooltip';

const mockUpdate = jest.fn();

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/database-yjs', () => ({
  ...jest.requireActual('@/application/database-yjs/fields/select-option/select_option.type'),
  useDatabaseContext: () => ({}),
}));
jest.mock('@/application/database-yjs/dispatch', () => ({
  useDeleteSelectOption: () => jest.fn(),
  useUpdateSelectOption: () => mockUpdate,
}));
jest.mock('@/components/app/hooks/useSubscriptionPlan', () => ({ useSubscriptionPlan: () => ({ isPro: false }) }));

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
  beforeEach(() => mockUpdate.mockClear());

  it('saves a draft when another option is clicked before the input blurs', async () => {
    render(menu('Interview'));
    const input = screen.getByRole('textbox');

    await waitFor(() => expect(document.activeElement).toBe(input));
    fireEvent.change(input, { target: { value: 'Phone interview' } });
    fireEvent.pointerDown(document.body);
    expect(mockUpdate).toHaveBeenCalledWith('interview', { name: 'Phone interview' });
  });

  it('uses the latest name on reopen and follows peer renames until the user types', () => {
    const { rerender } = render(menu('Interview', false));

    rerender(menu('Panel review'));
    const input = screen.getByRole<HTMLInputElement>('textbox');

    expect(input.value).toBe('Panel review');
    rerender(menu('Final round'));
    expect(input.value).toBe('Final round');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('changes only the color after another editor renames an option', () => {
    const { rerender } = render(menu('Interview'));

    rerender(menu('Panel review'));
    fireEvent.blur(screen.getByRole('textbox'));
    fireEvent.click(screen.getAllByRole('button')[0]);
    expect(mockUpdate.mock.calls).toEqual([['interview', { color: SelectOptionColor.OptionColor1 }]]);
  });
});
