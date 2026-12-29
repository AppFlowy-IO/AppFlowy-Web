import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createInstance } from 'i18next';
import { useState } from 'react';
import { DragDropContext, Draggable, Droppable } from 'react-beautiful-dnd';
import { I18nextProvider, initReactI18next } from 'react-i18next';

import de from '@/@types/translations/de-DE.json';
import en from '@/@types/translations/en.json';
import ko from '@/@types/translations/ko-KR.json';
import tw from '@/@types/translations/zh-TW.json';
import { readShowWhen, visibleResponse } from '@/application/database-yjs/form-conditions';
import type { FormAnswerValue, PublicQuestion, ShowWhen, ShowWhenCondition } from '@/application/types/form';

import { ShowWhenEditor, invalidRule } from '../ShowWhenEditor';

beforeAll(async () => {
  await createInstance()
    .use(initReactI18next)
    .init({ lng: 'en', resources: { en: { translation: en } } });
});

const consent: ShowWhenCondition = { question_id: 'consent', operator: 'checked' };
const track: ShowWhenCondition = { question_id: 'team', operator: 'equals', option_id: 'eng' };
const skill: ShowWhenCondition = { question_id: 'skills', operator: 'contains', option_id: 'rust' };
const choices = [consent, track, skill].map((condition, index) => ({ condition, index, label: condition.question_id }));

const button = (name: string | RegExp) => screen.getByRole('button', { name });
// Not by role: a draggable card is a button too, and takes its name from its contents.
const toggle = () => screen.getByText(/^Show when/).closest('button')!;

/** Opens a menu from the keyboard and picks an item once its choices are checked. */
async function pick(trigger: HTMLElement, item: string, offered: string[]) {
  fireEvent.keyDown(trigger, { key: 'Enter' });
  const items = Array.from((await screen.findByRole('menu')).querySelectorAll<HTMLElement>('[role^="menuitem"]'));

  expect(items.map((option) => option.textContent)).toEqual(offered);
  fireEvent.click(items[offered.indexOf(item)]);
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
}

function Editor({ initial, onChange }: { initial?: ShowWhen; onChange?: (rule?: ShowWhen) => void }) {
  const [rule, setRule] = useState(initial);

  return (
    <ShowWhenEditor
      index={3}
      rule={rule}
      choices={choices}
      onChange={(next) => {
        onChange?.(next);
        setRule(next);
      }}
    />
  );
}

it('offers only earlier choices and flags reordered or deleted choices', async () => {
  const onChange = jest.fn();
  const rule = { mode: 'all' as const, conditions: [track] };
  const { rerender } = render(<ShowWhenEditor index={2} choices={choices} onChange={onChange} />);

  fireEvent.click(toggle());
  await pick(button('Add condition…'), 'team', ['consent', 'team']);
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

it('adds, changes and removes conditions and matches all or any of them', async () => {
  const onChange = jest.fn();

  render(<Editor onChange={onChange} />);
  expect(toggle().getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('button', { name: 'Add condition…' })).toBeNull();
  fireEvent.click(toggle());
  expect(toggle().getAttribute('aria-expanded')).toBe('true');
  expect(document.getElementById(toggle().getAttribute('aria-controls')!)).toBeTruthy();

  await pick(button('Add condition…'), 'consent', ['consent', 'team', 'skills']);
  expect(onChange).toHaveBeenLastCalledWith({ mode: 'all', conditions: [consent] });
  // One condition has nothing to combine.
  expect(screen.queryByRole('button', { name: /^Match conditions/ })).toBeNull();
  await pick(button('Add condition…'), 'team', ['team', 'skills']);
  expect(toggle().textContent).toBe('Show when · consent and team');

  await pick(button(/^Match conditions/), 'Any condition', ['All conditions', 'Any condition']);
  expect(onChange).toHaveBeenLastCalledWith({ mode: 'any', conditions: [consent, track] });
  expect(toggle().textContent).toBe('Show when · consent or team');
  await pick(button(/^Condition 2/), 'skills', ['consent', 'team', 'skills']);
  expect(onChange).toHaveBeenLastCalledWith({ mode: 'any', conditions: [consent, skill] });

  fireEvent.click(button('Remove condition 1'));
  expect(onChange).toHaveBeenLastCalledWith({ mode: 'any', conditions: [skill] });
  fireEvent.click(button('Remove condition 1'));
  expect(onChange).toHaveBeenLastCalledWith(undefined);
  expect(toggle().textContent).toBe('Show when');
  expect(screen.queryByRole('button', { name: 'Always show' })).toBeNull();
});

it.each([
  ['zh-TW', tw, '刪除條件 2'],
  ['ko-KR', ko, '조건 2 제거'],
  ['de-DE', de, 'Entfernen 2'],
] as const)('includes the visible action and the condition number in the %s accessible name', async (lng, catalog, name) => {
  const language = createInstance();

  await language.init({ lng, fallbackLng: 'en', resources: { en: { translation: en }, [lng]: { translation: catalog } } });
  render(
    <I18nextProvider i18n={language}>
      <Editor initial={{ mode: 'all', conditions: [consent, track] }} />
    </I18nextProvider>
  );
  fireEvent.click(toggle());
  const remove = button(name);

  expect(remove.textContent).toBe(language.t('button.remove'));
  expect(name).toContain(remove.textContent);
  fireEvent.click(remove);
  expect(toggle().textContent).toBe('Show when · consent');
});

it('opens for a missing choice, repairs it in place and closes again', async () => {
  const onChange = jest.fn();
  const missing: ShowWhenCondition = { question_id: 'team', operator: 'equals', option_id: 'deleted' };

  render(<Editor initial={{ mode: 'all', conditions: [missing] }} onChange={onChange} />);
  expect(toggle().getAttribute('aria-expanded')).toBe('true');
  expect(toggle().textContent).toBe('Show when · Missing choice');
  expect(screen.getByRole('alert')).toBeTruthy();
  const offered = ['Missing choice', 'consent', 'team', 'skills'];

  await pick(button(/^Condition 1/), 'Missing choice', offered);
  expect(onChange).not.toHaveBeenCalled();
  await pick(button(/^Condition 1/), 'team', offered);
  expect(onChange).toHaveBeenLastCalledWith({ mode: 'all', conditions: [track] });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(toggle().getAttribute('aria-expanded')).toBe('false');
});

it('opens again when an edit to an earlier question breaks the rule', () => {
  const rule = { mode: 'all' as const, conditions: [track] };
  const { rerender } = render(<ShowWhenEditor index={3} rule={rule} choices={choices} onChange={jest.fn()} />);

  expect(toggle().getAttribute('aria-expanded')).toBe('false');
  rerender(<ShowWhenEditor index={3} rule={rule} choices={[choices[0], choices[2]]} onChange={jest.fn()} />);
  expect(toggle().getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('alert')).toBeTruthy();
});

it('never cuts off the answer that tells two choices of one question apart', async () => {
  render(<Editor initial={{ mode: 'all', conditions: [consent] }} />);
  fireEvent.click(toggle());
  for (const trigger of [button('Add condition…'), button(/^Condition 1/)]) {
    fireEvent.keyDown(trigger, { key: 'Enter' });
    const menu = await screen.findByRole('menu');

    expect(menu.querySelectorAll('[role^="menuitem"]').length).toBeGreaterThan(1);
    expect(menu.querySelector('.truncate')).toBeNull();
    fireEvent.keyDown(menu, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  }
});

it('responds to Space inside a draggable question card and never starts a drag from its controls', async () => {
  const onDragStart = jest.fn();

  render(
    <DragDropContext onDragStart={onDragStart} onDragEnd={jest.fn()}>
      <Droppable droppableId='questions'>
        {(list) => (
          <div ref={list.innerRef} {...list.droppableProps}>
            <Draggable draggableId='question' index={0}>
              {(card) => (
                <div ref={card.innerRef} {...card.draggableProps} {...card.dragHandleProps} data-testid='card'>
                  <Editor initial={{ mode: 'all', conditions: [consent, track] }} />
                </div>
              )}
            </Draggable>
            {list.placeholder}
          </div>
        )}
      </Droppable>
    </DragDropContext>
  );
  // The browser presses a button on Space unless the drag sensor cancels the key.
  const keepsSpace = (element: HTMLElement) => fireEvent.keyDown(element, { key: ' ', keyCode: 32 });

  expect(keepsSpace(toggle())).toBe(true);
  fireEvent.click(toggle());
  for (const name of ['Remove condition 1', 'Always show']) expect(keepsSpace(button(name))).toBe(true);
  await pick(button('Add condition…'), 'skills', ['skills']);
  expect(toggle().textContent).toBe('Show when · consent and team and skills');
  expect(onDragStart).not.toHaveBeenCalled();
  // The card itself still lifts on Space.
  expect(keepsSpace(screen.getByTestId('card'))).toBe(false);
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
