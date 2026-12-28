import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';

import { loadParityFixture } from '@/application/database-yjs/__tests__/dashboard-parity-helpers';

import { useNumberFilterDraft } from '../useNumberFilterDraft';

let number: string;
let setNumber: (value: string) => void;

function Harness({ content, percentAsFraction }: { content: string; percentAsFraction: boolean }) {
  const [value, updateValue] = useState(content);

  number = value;
  setNumber = updateValue;
  return <input {...useNumberFilterDraft({ value, updateValue, percentAsFraction })} />;
}

function renderInput(content = '', percentAsFraction = true): HTMLInputElement {
  render(<Harness content={content} percentAsFraction={percentAsFraction} />);
  return screen.getByRole('textbox');
}

const change = (input: HTMLInputElement, value: string, caret = value.length) =>
  fireEvent.change(input, { target: { value, selectionStart: caret, selectionEnd: caret } });

describe('useNumberFilterDraft', () => {
  it.each([
    // typed, then in the input, then in the filter
    ['2,5', '2,5', '2.5'],
    ['2,500', '2,500', '2500'],
    ['-2 500.75', '-2 500.75', '-2500.75'],
    ['1,23,456', '1,23,456', '123456'],
    ['€1.234', '€1.234', '1234'],
    ['1e5', '1e5', '100000'],
    ['2500 ', '2500 ', '2500'],
    ['2.50', '2.50', '2.50'],
    ['-.5', '-.5', '-.5'],
    ['-', '-', ''],
    ['5 kg', '5 ', '5'],
    ['50%', '50%', '0.5'],
    ['%', '', ''],
    ['abc', '', ''],
  ])('reads %p while it is typed', (typed, shown, expected) => {
    const input = renderInput();

    [...typed].forEach((key) => change(input, input.value + key));
    expect([input.value, number]).toEqual([shown, expected]);
    fireEvent.blur(input);
    expect(input.value).toBe(expected);
  });

  it('saves the numbers of the shared file', () => {
    const { filtered } = loadParityFixture<{ filtered: { typed: Record<string, string> } }>('number-formats.json');
    const input = renderInput();

    for (const [typed, saved] of Object.entries(filtered.typed)) {
      change(input, '');
      [...typed].forEach((key) => change(input, input.value + key));
      expect([typed, input.value, number]).toEqual([typed, typed, saved]);
    }
  });

  // "Percent checked" and the like count to 100.
  it('takes no percent sign if it would not mean a fraction', () => {
    const input = renderInput('', false);

    [...'50%'].forEach((key) => change(input, input.value + key));
    expect([input.value, number]).toEqual(['50', '50']);
  });

  it.each([
    ['$2,500.00', '2500'],
    ['NOK\u00a02,500.00', '2500'],
    ['(5)', '-5'],
    ['５', '5'],
    ['12 pieces', '7'],
    ['12,5 %', '0.125'],
    ['50% off', '7'],
    ['', ''],
  ])('reads %p when it is pasted', (pasted, expected) => {
    change(renderInput('7'), pasted);
    expect(number).toBe(expected);
  });

  it('keeps the caret when a letter is rejected', () => {
    const input = renderInput('12345');

    change(input, '12x345', 3);
    expect([input.value, input.selectionStart, number]).toEqual(['12345', 2, '12345']);
  });

  it('lets a text of an older version be corrected', () => {
    const input = renderInput('12 pieces');

    change(input, '12 piece');
    expect([input.value, number]).toEqual(['12 piece', '12 pieces']);
    change(input, '12');
    expect([input.value, number]).toEqual(['12', '12']);
  });

  it('shows a new value from elsewhere', () => {
    const input = renderInput();

    change(input, '2,5');
    act(() => setNumber('7'));
    expect(input.value).toBe('7');
  });
});
