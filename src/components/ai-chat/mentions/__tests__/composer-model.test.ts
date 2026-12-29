import { createEditor, Editor, Transforms } from 'slate';
import { withHistory } from 'slate-history';
import { withReact } from 'slate-react';

import { EditorMarkFormat } from '@/application/slate-yjs/types';
import { Mention, MentionTargetKind, MentionType } from '@/application/types';
import type { SerializedQuestion } from '@/components/chat/lib/mentions';

import {
  composerMentionKinds,
  composerPill,
  composerQuestion,
  composerValue,
  pillFromPick,
  replaceComposerValue,
  withChatComposer,
} from '../composer-model';

const PAGE = '11111111-1111-4111-8111-111111111111';
const PERSON = '22222222-2222-4222-8222-222222222222';
const GRID = '33333333-3333-4333-8333-333333333333';

// The example of the wire contract: '@Q3 Plan' is 0 to 8 and '@Annie Lee' is 18 to 28.
const question: SerializedQuestion = {
  content: '@Q3 Plan what did @Annie Lee commit to?',
  mentions: [
    { type: 'page', view_id: PAGE, start: 0, end: 8 },
    { type: 'person', person_id: PERSON, start: 18, end: 28 },
  ],
};

const pagePick: Mention = { type: MentionType.PageRef, page_id: PAGE, data: { title: 'Q3 Plan' } };
const personPick: Mention = {
  type: MentionType.Person,
  person_id: PERSON,
  person_name: 'Annie Lee',
  page_id: 'chat',
  data: { title: 'Annie Lee' },
};

const LABELS = { untitled: 'Untitled', anonymous: 'Anonymous' };

function box(value: SerializedQuestion = { content: '', mentions: [] }) {
  const editor = withChatComposer(withReact(withHistory(createEditor())), { fallbackLabels: () => LABELS });

  editor.children = composerValue(value);
  Transforms.select(editor, Editor.end(editor, []));
  return editor;
}

/** What the @ menu does with the item it was asked to insert (MentionPanel's `handleAddMention`). */
function pick(editor: ReturnType<typeof box>, mention: Mention) {
  editor.flushLocalChanges();
  Transforms.insertText(editor, '@');
  const { anchor, focus } = editor.selection ?? Editor.range(editor, []);

  Transforms.select(editor, { anchor: { path: anchor.path, offset: anchor.offset - 1 }, focus });
  editor.addMark(EditorMarkFormat.Mention, mention);
  Transforms.collapse(editor, { edge: 'end' });
}

function clipboard(text: string) {
  const written: Record<string, string> = {};
  const data = {
    getData: (type: string) => (type === 'text/plain' ? text : `<b>${text}</b>`),
    setData: (type: string, value: string) => {
      written[type] = value;
    },
  } as unknown as DataTransfer;

  return { data, written };
}

describe('the value of the message box', () => {
  it('shows a question as text with a pill at each mention, and reads it back as it was', () => {
    const [paragraph] = composerValue(question);

    expect(paragraph).toEqual({
      type: 'paragraph',
      children: [
        { text: '' },
        { type: 'chat_mention', data: { kind: 'page', viewId: PAGE, label: 'Q3 Plan' }, children: [{ text: '' }] },
        { text: ' what did ' },
        {
          type: 'chat_mention',
          data: { kind: 'person', personId: PERSON, label: 'Annie Lee' },
          children: [{ text: '' }],
        },
        { text: ' commit to?' },
      ],
    });
    expect(composerQuestion(composerValue(question))).toEqual(question);
  });

  it('keeps an emoji and a line break in the text around a pill', () => {
    const value: SerializedQuestion = {
      content: '👍 first\n@Q3 Plan 🚀',
      mentions: [{ type: 'page', view_id: PAGE, start: 9, end: 17 }],
    };

    expect(value.content.slice(9, 17)).toBe('@Q3 Plan');
    expect(composerQuestion(composerValue(value))).toEqual(value);
  });

  it('shows the plain text when a range does not fit it', () => {
    const value: SerializedQuestion = {
      content: 'ask @Q3 Plan',
      mentions: [{ type: 'page', view_id: PAGE, start: 0, end: 4 }],
    };

    expect(composerValue(value)).toEqual([{ type: 'paragraph', children: [{ text: 'ask @Q3 Plan' }] }]);
    expect(composerQuestion(composerValue(value))).toEqual({ content: 'ask @Q3 Plan', mentions: [] });
  });

  it('reads the line breaks of another system as line breaks', () => {
    expect(composerQuestion(composerValue({ content: 'one\r\ntwo\rthree', mentions: [] })).content).toBe(
      'one\ntwo\nthree'
    );
  });

  it('reads blocks as lines', () => {
    expect(
      composerQuestion([
        { type: 'paragraph', children: [{ text: 'one' }] },
        { type: 'paragraph', children: [{ text: 'two' }] },
      ]).content
    ).toBe('one\ntwo');
  });

  it('takes the place of what the box held, and leaves nothing to undo', () => {
    const editor = box();

    editor.insertText('draft');
    expect(editor.history.undos).toHaveLength(1);
    replaceComposerValue(editor, question);

    expect(composerQuestion(editor.children)).toEqual(question);
    expect(editor.history).toEqual({ undos: [], redos: [] });
    expect(editor.selection?.anchor).toEqual(Editor.end(editor, []));
  });
});

describe('an item picked in the @ menu', () => {
  it('becomes a pill with its range in the text that is sent', () => {
    const editor = box();

    pick(editor, pagePick);
    editor.insertText(' what did ');
    pick(editor, personPick);
    editor.insertText(' commit to?');

    expect(composerQuestion(editor.children)).toEqual(question);
  });

  it('leaves the caret after the pill, where typing goes on', () => {
    const editor = box({ content: 'ask ', mentions: [] });

    pick(editor, pagePick);
    editor.insertText('!');

    expect(composerQuestion(editor.children)).toEqual({
      content: 'ask @Q3 Plan!',
      mentions: [{ type: 'page', view_id: PAGE, start: 4, end: 12 }],
    });
  });

  it.each<[string, Mention, ReturnType<typeof pillFromPick>]>([
    ['a page', pagePick, { kind: 'page', viewId: PAGE, label: 'Q3 Plan' }],
    [
      'a page without a title',
      { type: MentionType.PageRef, page_id: PAGE, data: { title: '  ' } },
      { kind: 'page', viewId: PAGE, label: 'Untitled' },
    ],
    [
      'a database, by the view that shows it',
      { type: MentionType.PageRef, page_id: GRID, database_id: 'db', database_view_id: GRID, data: { title: 'Tasks' } },
      { kind: 'page', viewId: GRID, label: 'Tasks' },
    ],
    ['a database whose view is not known', { type: MentionType.PageRef, page_id: 'db', database_id: 'db' }, undefined],
    [
      'a database row',
      {
        type: MentionType.PageRef,
        page_id: GRID,
        database_id: 'db',
        database_view_id: GRID,
        row_id: 'row',
        data: { title: 'Row' },
      },
      undefined,
    ],
    ['a person', personPick, { kind: 'person', personId: PERSON, label: 'Annie Lee' }],
    [
      'a person named in the title alone',
      { type: MentionType.Person, person_id: PERSON, data: { title: 'Annie Lee', subtitle: 'annie@example.com' } },
      { kind: 'person', personId: PERSON, label: 'Annie Lee' },
    ],
    // Every reader of the chat sees the label, guests included: an address is never one.
    [
      'a person known by an address',
      {
        type: MentionType.Person,
        person_id: PERSON,
        person_name: '',
        data: { title: '', subtitle: 'annie@example.com' },
      },
      { kind: 'person', personId: PERSON, label: 'Anonymous' },
    ],
    [
      'a person without a name, whom the menu titles and names by their address',
      {
        type: MentionType.Person,
        person_id: PERSON,
        person_name: 'annie@example.com',
        data: { title: 'annie@example.com', subtitle: 'annie@example.com' },
      },
      { kind: 'person', personId: PERSON, label: 'Anonymous' },
    ],
    ['a person without an id', { type: MentionType.Person, person_name: 'Annie Lee' }, undefined],
    ['a date', { type: MentionType.Date, date: '2026-10-05' }, undefined],
    ['a link', { type: MentionType.externalLink, url: 'https://appflowy.com' }, undefined],
    ['a page made from the menu', { type: MentionType.childPage, page_id: PAGE }, undefined],
  ])('reads %s', (_name, mention, pill) => {
    expect(pillFromPick(mention, LABELS)).toEqual(pill);
  });

  it('leaves the "@" as text when the box cannot hold the item', () => {
    const editor = box({ content: 'see ', mentions: [] });

    pick(editor, { type: MentionType.Date, date: '2026-10-05' });
    editor.insertText('later');

    expect(composerQuestion(editor.children)).toEqual({ content: 'see @later', mentions: [] });
  });

  it('takes no other mark', () => {
    const editor = box({ content: 'bold', mentions: [] });

    Transforms.select(editor, Editor.range(editor, []));
    editor.addMark(EditorMarkFormat.Bold, true);

    expect(editor.children).toEqual([{ type: 'paragraph', children: [{ text: 'bold' }] }]);
  });

  it('asks the menu for people, pages and databases, as the chat allows', () => {
    expect(composerMentionKinds({ pages: true, people: true })).toEqual([
      MentionTargetKind.Person,
      MentionTargetKind.Page,
      MentionTargetKind.Database,
    ]);
    expect(composerMentionKinds({ pages: false, people: true })).toEqual([MentionTargetKind.Person]);
    expect(composerMentionKinds({ pages: true, people: false })).toEqual([
      MentionTargetKind.Page,
      MentionTargetKind.Database,
    ]);
  });
});

describe('editing around a pill', () => {
  it('removes a pill as one unit on Backspace', () => {
    const editor = box({ content: 'ask @Q3 Plan', mentions: [{ type: 'page', view_id: PAGE, start: 4, end: 12 }] });

    editor.deleteBackward('character');

    expect(composerQuestion(editor.children)).toEqual({ content: 'ask ', mentions: [] });
  });

  it('undoes and redoes a pick in one step', () => {
    const editor = box({ content: 'ask ', mentions: [] });
    const picked = { content: 'ask @Q3 Plan', mentions: [{ type: 'page', view_id: PAGE, start: 4, end: 12 }] };

    pick(editor, pagePick);
    expect(composerQuestion(editor.children)).toEqual(picked);
    editor.undo();
    expect(composerQuestion(editor.children)).toEqual({ content: 'ask ', mentions: [] });
    editor.redo();
    expect(composerQuestion(editor.children)).toEqual(picked);
  });

  it('writes after a pill that is selected', () => {
    const editor = box(question);
    const [first] = Array.from(Editor.nodes(editor, { at: [], match: (node) => composerPill(node) !== undefined }));

    // A click on a pill puts the caret on it.
    Transforms.select(editor, Editor.start(editor, first[1]));
    editor.insertText('!');

    expect(composerQuestion(editor.children).content).toBe('@Q3 Plan! what did @Annie Lee commit to?');
  });

  it('breaks the line inside its text', () => {
    const editor = box({ content: 'one', mentions: [] });

    editor.insertBreak();
    editor.insertText('two');
    editor.insertSoftBreak();

    expect(editor.children).toHaveLength(1);
    expect(composerQuestion(editor.children).content).toBe('one\ntwo\n');
  });
});

describe('the clipboard', () => {
  it('pastes plain text, whatever else was copied', () => {
    const editor = box({ content: 'see ', mentions: [] });

    editor.insertData(clipboard('**bold** https://appflowy.com/app/w/v\r\n$$x$$ [[').data);

    expect(editor.children).toEqual([
      { type: 'paragraph', children: [{ text: 'see **bold** https://appflowy.com/app/w/v\n$$x$$ [[' }] },
    ]);
  });

  it('copies a pill as the text it is sent as', () => {
    const editor = box(question);
    const { data, written } = clipboard('');

    Transforms.select(editor, Editor.range(editor, []));
    editor.setFragmentData(data, 'copy');

    expect(written).toEqual({ 'text/plain': question.content });
  });

  it('copies nothing for a caret in the text', () => {
    const editor = box(question);
    const { data, written } = clipboard('');

    editor.setFragmentData(data, 'copy');

    expect(written).toEqual({});
  });
});
