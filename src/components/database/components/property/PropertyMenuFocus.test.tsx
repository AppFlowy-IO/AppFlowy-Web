import { act, fireEvent, render, screen } from '@testing-library/react';
import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';

import zh from '@/@types/translations/zh-CN.json';
import NumberPropertyMenuContent from '@/components/database/components/property/number/NumberPropertyMenuContent';
import PropertyProfile from '@/components/database/components/property/PropertyProfile';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

import type { ReactNode } from 'react';

beforeAll(async () => {
  await createInstance()
    .use(initReactI18next)
    .init({
      lng: 'zh-CN',
      fallbackLng: false,
      resources: { 'zh-CN': { translation: zh } },
    });
});

jest.mock('@/application/database-yjs', () => ({
  useFieldSelector: () => ({ field: { get: () => 'Budget' } }),
  parseNumberTypeOptions: () => ({ format: 0 }),
}));
jest.mock('@/application/database-yjs/dispatch', () => ({
  useUpdatePropertyNameDispatch: () => jest.fn(),
  useUpdatePropertyIconDispatch: () => jest.fn(),
  useUpdateNumberTypeOption: () => jest.fn(),
}));
jest.mock('@/components/database/components/field/FieldCustomIcon', () => () => null);
jest.mock('@/components/_shared/cutsom-icon', () => ({
  CustomIconPopover: ({ children }: { children: ReactNode }) => children,
}));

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

it('names the icon button and the name field in the language of the app', () => {
  render(propertyMenu());
  expect(screen.getByRole('button', { name: zh.disclosureAction.changeIcon })).toBeTruthy();
  expect(screen.getByLabelText(zh.board.propertyName)).toBe(screen.getByTestId('property-name-input'));
});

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
    const search = screen.getByPlaceholderText('搜索');

    expect(document.activeElement).toBe(search);
    fireEvent.change(search, { target: { value: 'doll' } });
    expect(screen.getByText('US dollar')).toBeTruthy();
    fireEvent.change(search, { target: { value: '新台' } });
    expect(screen.getByText('新台币')).toBeTruthy();
    expect(document.activeElement).toBe(search);
  });
});
