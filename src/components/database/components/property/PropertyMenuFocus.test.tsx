import { act, fireEvent, render, screen } from '@testing-library/react';

import NumberPropertyMenuContent from '@/components/database/components/property/number/NumberPropertyMenuContent';
import PropertyProfile from '@/components/database/components/property/PropertyProfile';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/database-yjs', () => ({
  useFieldSelector: () => ({ field: { get: () => 'Budget' } }),
  formats: [
    { value: 0, label: 'Number' },
    { value: 1, label: 'Dollar' },
  ],
  parseNumberTypeOptions: () => ({ format: 0 }),
}));
jest.mock('@/application/database-yjs/dispatch', () => ({
  useUpdatePropertyNameDispatch: () => jest.fn(),
  useUpdatePropertyIconDispatch: () => jest.fn(),
  useUpdateNumberTypeOption: () => jest.fn(),
}));
jest.mock('@/components/database/components/field/FieldCustomIcon', () => () => null);
jest.mock('@/components/_shared/cutsom-icon', () => ({ CustomIconPopover: () => null }));

function propertyMenu() {
  return (
    <DropdownMenu open>
      <DropdownMenuTrigger>Budget</DropdownMenuTrigger>
      <DropdownMenuContent>
        <PropertyProfile fieldId='budget' />
        <NumberPropertyMenuContent fieldId='budget' />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

describe('property editor focus during opening', () => {
  it('selects the field name on mount without overwriting a new caret on rerender', async () => {
    const { rerender } = render(propertyMenu());
    const name = screen.getByTestId<HTMLInputElement>('property-name-input');

    await act(async () => Promise.resolve());
    expect(document.activeElement).toBe(name);
    expect([name.selectionStart, name.selectionEnd]).toEqual([0, name.value.length]);
    name.setSelectionRange(2, 2);
    await act(async () => rerender(propertyMenu()));
    expect([name.selectionStart, name.selectionEnd]).toEqual([2, 2]);
  });

  it.each(['click', 'ArrowRight'])('accepts format searches immediately on %s', async (method) => {
    render(propertyMenu());
    const trigger = screen.getByText('Number');

    await act(async () => {
      if (method === 'click') {
        fireEvent.click(trigger);
      } else {
        trigger.focus();
        fireEvent.keyDown(trigger, { key: method });
      }
    });
    const search = screen.getByPlaceholderText('searchLabel');

    expect(document.activeElement).toBe(search);
    fireEvent.change(search, { target: { value: 'doll' } });
    expect(screen.getByText('Dollar')).toBeTruthy();
    expect(document.activeElement).toBe(search);
  });
});
