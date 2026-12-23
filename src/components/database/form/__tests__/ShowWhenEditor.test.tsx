import { fireEvent, render, screen } from '@testing-library/react';

import { readShowWhen, visibleResponse } from '@/application/database-yjs/form-conditions';
import type { FormAnswerValue, PublicQuestion, ShowWhenCondition } from '@/application/types/form';

import { ShowWhenEditor, invalidRule } from '../ShowWhenEditor';

const consent: ShowWhenCondition = { question_id: 'consent', operator: 'checked' };
const track: ShowWhenCondition = { question_id: 'team', operator: 'equals', option_id: 'eng' };
const skill: ShowWhenCondition = { question_id: 'skills', operator: 'contains', option_id: 'rust' };
const choices = [consent, track, skill].map((condition, index) => ({ condition, index, label: condition.question_id }));

it('offers only earlier choices and flags reordered or deleted choices', () => {
  const onChange = jest.fn();
  const rule = { mode: 'all' as const, conditions: [track] };
  const { rerender } = render(<ShowWhenEditor index={2} choices={choices} onChange={onChange} />);

  expect(screen.queryByText('skills')).toBeNull();
  fireEvent.change(screen.getByLabelText('Add condition'), { target: { value: '1' } });
  expect(onChange).toHaveBeenCalledWith(rule);
  rerender(<ShowWhenEditor index={1} rule={rule} choices={choices} onChange={onChange} />);
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(
    invalidRule(
      rule,
      choices.filter((c) => c.index !== 1),
      3
    )
  ).toBe(true);
  expect(
    invalidRule(
      rule,
      choices.map((c) => ({ ...c, label: 'renamed' })),
      3
    )
  ).toBe(false);
  fireEvent.click(screen.getByText('Always show'));
  expect(onChange).toHaveBeenCalledWith();
});

it('keeps corrupt authoring data visible for repair', () => {
  for (const raw of ['{', '{}', '{"mode":"all","conditions":[null]}', 123]) {
    expect(invalidRule(readShowWhen(raw), choices, 3)).toBe(true);
  }
});

it.each(['all', 'any'] as const)('applies %s in order without allowing a hidden parent to expose files', (mode) => {
  const questions = [
    { id: 'consent' },
    { id: 'team' },
    { id: 'skills', show_when: { mode, conditions: [consent, track] } },
    { id: 'attachment', show_when: { mode: 'all', conditions: [skill] } },
  ] as PublicQuestion[];
  const values: Record<string, FormAnswerValue> = {
    consent: { kind: 'checkbox', value: false },
    team: { kind: 'single_select', option_id: 'eng' },
    skills: { kind: 'multi_select', option_ids: ['rust'] },
    attachment: { kind: 'files', files: [] },
  };
  const response = () => visibleResponse(questions, values, (q) => values[q.id]);

  expect(Boolean(response().answers.attachment)).toBe(mode === 'any');
  values.consent = { kind: 'checkbox', value: true };
  expect(response().answers.attachment).toBeTruthy();
  values.consent = { kind: 'checkbox', value: false };
  values.team = { kind: 'single_select', option_id: null };
  expect(Object.keys(response().answers)).toEqual(['consent', 'team']);
});
