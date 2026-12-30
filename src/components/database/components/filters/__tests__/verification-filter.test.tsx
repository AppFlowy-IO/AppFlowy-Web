import { fireEvent, render, renderHook, screen } from '@testing-library/react';
import * as Y from 'yjs';

import { FieldType, Filter } from '@/application/database-yjs/database.type';
import {
  serializeVerificationFilter,
  VerificationFilterCondition as Condition,
  VerificationFilterStatus as Status,
} from '@/application/database-yjs/fields/verification';
import { DateFormat, YDatabaseField, YjsDatabaseKey } from '@/application/types';
import { MetadataKey } from '@/application/user-metadata';

import { ValueInput } from '../advanced/FilterControls';
import { useFilterChipLabel } from '../overview/useFilterChipLabel';

let mockField: YDatabaseField;
let mockLanguage = 'en';
let mockUser: { metadata: Record<string, unknown> } | undefined;

jest.mock('@/application/database-yjs/context', () => ({
  ...jest.requireActual('@/application/database-yjs/context'),
  useConditionsReadOnly: () => false,
}));
jest.mock('@/application/database-yjs/selector', () => ({
  useFieldSelector: () => ({ field: mockField }),
  useFormulaResultType: () => 'any',
}));
jest.mock('@/application/database-yjs/dispatch/sort-filter', () => ({
  ...jest.requireActual('@/application/database-yjs/dispatch/sort-filter'),
  useUpdateFilter: () => jest.fn(),
  useUpdateAdvancedFilter: () => jest.fn(),
}));
jest.mock('@/components/main/app.hooks', () => ({
  useCurrentUser: () => mockUser,
  useCurrentUserOptional: () => mockUser,
}));
jest.mock('react-i18next', () => {
  const texts = jest.requireActual('@/@types/translations/en.json');

  return {
    useTranslation: () => ({
      t: (key: string) => key.split('.').reduce((node, part) => node[part], texts),
      i18n: { language: mockLanguage },
    }),
  };
});

const micros = (date: Date) => BigInt(date.getTime()) * 1000n;
const after = micros(new Date(2026, 11, 1));
const before = micros(new Date(2026, 11, 15, 23, 59, 59, 999));

function rule(condition: Condition, expiresAfterMicros: bigint | null = null, expiresBeforeMicros: bigint | null = null) {
  const content = serializeVerificationFilter({
    condition,
    status: Status.Verified,
    expiresAfterMicros,
    expiresBeforeMicros,
  });

  return { id: 'rule', fieldId: 'verification', condition, content } as Filter;
}

beforeEach(() => {
  mockLanguage = 'en';
  mockUser = undefined;
  mockField = new Y.Doc().getMap('field') as unknown as YDatabaseField;
  mockField.set(YjsDatabaseKey.type, FieldType.Verification);
});

describe('the chip of a Verification filter', () => {
  const chip = (filter: Filter) => renderHook(() => useFilterChipLabel(filter)).result.current;

  it.each([
    [rule(Condition.Is), 'Is Verified'],
    [rule(Condition.IsNot), 'Is not Verified'],
    [rule(Condition.IsEmpty), 'Is empty'],
    [rule(Condition.IsNotEmpty), 'Is not empty'],
    [
      rule(Condition.Is, after, before),
      'Is Verified, Expires on or after: 12/01/2026, Expires on or before: 12/15/2026',
    ],
    [rule(Condition.IsNotEmpty, null, before), 'Is not empty, Expires on or before: 12/15/2026'],
    [rule(Condition.Is, null, 2n ** 63n - 1n), 'Is Verified, Expires on or before: Unsupported date'],
  ])('reads the condition, the status and the dates (%#)', (filter, description) => {
    expect(chip(filter)).toMatchObject({ description, hasContent: true });
  });

  it.each([
    [DateFormat.ISO, '2026-12-15'],
    // The month follows the language of the app.
    [DateFormat.Friendly, '15. Dez. 2026'],
  ])('writes a date in the format of the account (%s)', (dateFormat, date) => {
    mockLanguage = 'de-DE';
    mockUser = { metadata: { [MetadataKey.DateFormat]: dateFormat } };
    expect(chip(rule(Condition.IsNotEmpty, null, before)).description).toContain(date);
  });
});

describe('the value of a Verification rule in the advanced filter', () => {
  const show = (filter: Filter) => render(<ValueInput filter={filter} fieldType={FieldType.Verification} />);

  it.each([
    [rule(Condition.Is), 'Verified'],
    [rule(Condition.IsNot, null, before), 'Verified, Expires on or before: 12/15/2026'],
    [rule(Condition.IsNotEmpty), 'Any date'],
    [rule(Condition.IsNotEmpty, after), 'Expires on or after: 12/01/2026'],
  ])('reads the status and the dates (%#)', (filter, text) => {
    show(filter);
    expect(screen.getByTestId('advanced-filter-verification-input').textContent).toBe(text);
  });

  it('shows the whole text on hover when it is cut', async () => {
    show(rule(Condition.IsNotEmpty, after));
    const label = screen.getByText(/^Expires on or after: /);
    const text = label.textContent;

    Object.defineProperties(label, { clientWidth: { value: 90 }, scrollWidth: { value: 220 } });
    fireEvent.pointerMove(label);

    expect((await screen.findByRole('tooltip')).textContent).toBe(text);
  });

  it('opens the editor without a second condition', () => {
    global.ResizeObserver = class {
      observe = () => undefined;
      unobserve = () => undefined;
      disconnect = () => undefined;
    };
    show(rule(Condition.Is));
    fireEvent.click(screen.getByTestId('advanced-filter-verification-input'));
    expect(screen.getByTestId(`verification-filter-${Status.Expired}`)).toBeTruthy();
    expect(screen.queryByTestId('filter-condition-trigger')).toBeNull();
  });

  it('has no value to choose for "Is empty"', () => {
    show(rule(Condition.IsEmpty));
    expect(screen.queryByTestId('advanced-filter-verification-input')).toBeNull();
  });
});
