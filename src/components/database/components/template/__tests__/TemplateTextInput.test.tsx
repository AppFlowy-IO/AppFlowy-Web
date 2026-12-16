import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import * as Y from 'yjs';

import type { TemplateDraft } from '@/application/database-yjs/template/draft';
import { templatePage, variablesKey } from '@/application/database-yjs/template/variables';
import { initializeDocumentStructure } from '@/application/slate-yjs/utils/yjs';
import { YDoc } from '@/application/types';

import { TemplateLabel } from '../TemplateChoices';
import { TemplateParentContext } from '../TemplateParentContext';
import { DatabaseTextInput } from '../TemplateTextInput';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, options: { defaultValue: string }) => options.defaultValue }),
}));

function setup(initial = '') {
  const doc = new Y.Doc() as YDoc;

  initializeDocumentStructure(doc, true, doc.guid);
  const parent = {
    documentId: doc.guid,
    databaseId: 'db',
    depth: 1,
    changed: jest.fn(),
    loaded: jest.fn(),
    draft: { doc } as TemplateDraft,
  };

  const blur = jest.fn();

  function Title() {
    const [value, setValue] = useState(initial);

    return <DatabaseTextInput templateStyle value={value} onValueChange={setValue} onBlur={blur} />;
  }

  render(
    <TemplateParentContext.Provider value={parent}>
      <Title />
    </TemplateParentContext.Provider>
  );
  const input = screen.getByRole<HTMLTextAreaElement>('textbox');
  const enter = (value: string, end = value.length) =>
    fireEvent.change(input, { target: { value, selectionStart: end, selectionEnd: end } });

  return { doc, input, enter, blur, changed: parent.changed };
}

it('keeps existing text literal until an explicit pick and preserves both sides of the caret', () => {
  const { doc, input, enter, changed } = setup('Plan @today');

  expect(screen.queryByTestId('template-mention-@today')).toBeNull();
  enter('Team @to plan', 8);
  expect(screen.queryByTestId('template-mention-@me')).toBeNull();
  expect(changed).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(input.value).toBe('Team @today+7 plan');
  expect(input.selectionStart).toBe(13);
  expect(templatePage(doc).data[variablesKey]).toBe(true);
  expect(changed).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('template-mention-@today')).toBeNull();
});

it('ignores email, partial words and IME confirmation and dismisses without enabling expansion', () => {
  const { doc, input, enter } = setup();

  enter('@');
  expect(screen.queryByTestId('template-mention-@this_page')).toBeNull();
  enter('mail@me');
  expect(screen.queryByTestId('template-mention-@me')).toBeNull();
  enter('@member', 3);
  expect(screen.queryByTestId('template-mention-@me')).toBeNull();
  enter('@m');
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
  expect(input.value).toBe('@m');
  expect(screen.getByTestId('template-mention-@me')).toBeTruthy();
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(screen.queryByTestId('template-mention-@me')).toBeNull();
  expect(templatePage(doc).data[variablesKey]).toBeUndefined();
});

it('accepts a click and lets the author return to literal text', () => {
  const { doc, input, enter } = setup();

  enter('By @');
  fireEvent.click(screen.getByTestId('template-mention-@me'));
  expect(input.value).toBe('By @me');
  expect(templatePage(doc).data[variablesKey]).toBe(true);
  enter('By @me @');
  fireEvent.click(screen.getByRole('checkbox'));
  expect(input.value).toBe('By @me ');
  expect(templatePage(doc).data[variablesKey]).toBeUndefined();
});

it('announces the selected suggestion, keeps focus within the field and restores the caret after a keyboard choice', () => {
  const { input, enter, doc, blur } = setup();

  input.focus();
  enter('By @ team', 4);
  const list = screen.getByRole('listbox', { name: 'When duplicated' });

  expect(input.getAttribute('aria-controls')).toBe(list.id);
  expect(input.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { selected: true }).id);
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  expect(input.getAttribute('aria-activedescendant')).toBe(screen.getByTestId('template-mention-@now').id);
  fireEvent.keyDown(input, { key: 'Tab' });
  const preference = screen.getByRole('checkbox');

  expect(list.contains(preference)).toBe(false);
  expect(document.activeElement).toBe(preference);
  fireEvent.keyDown(preference, { key: 'Tab', shiftKey: true });
  expect(document.activeElement).toBe(input);
  fireEvent.keyDown(input, { key: 'Tab' });
  fireEvent.click(preference);
  expect(input.value).toBe('By  team');
  expect(input.selectionStart).toBe(3);
  expect(document.activeElement).toBe(input);
  expect(templatePage(doc).data[variablesKey]).toBe(true);
  expect(blur).not.toHaveBeenCalled();
});

it('leaves the trigger literal when Escape dismisses the preference', () => {
  const { input, enter, doc, blur } = setup();

  input.focus();
  enter('Plan @');
  fireEvent.keyDown(input, { key: 'Tab' });
  fireEvent.keyDown(screen.getByRole('checkbox'), { key: 'Escape' });
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe('Plan @');
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(templatePage(doc).data[variablesKey]).toBeUndefined();
  expect(blur).not.toHaveBeenCalled();
});

it('reveals a clipped editor banner on keyboard focus without adding a stop for short names', async () => {
  const { rerender } = render(<TemplateLabel multiline>Tasks</TemplateLabel>);
  const label = screen.getByText('Tasks');

  expect(label.tabIndex).toBe(-1);
  // jsdom has no layout. Model the two visible lines of a longer database name.
  Object.defineProperty(label, 'clientHeight', { value: 40 });
  Object.defineProperty(label, 'scrollHeight', { value: 60 });
  const name = 'Planning for the next quarter and team review';

  rerender(<TemplateLabel multiline>{name}</TemplateLabel>);
  expect(label.tabIndex).toBe(0);
  act(() => label.focus());
  expect(screen.queryByRole('tooltip')).toBeNull();
  expect((await screen.findByRole('tooltip')).textContent).toBe(name);
  act(() => label.blur());
  expect(screen.queryByRole('tooltip')).toBeNull();
});
