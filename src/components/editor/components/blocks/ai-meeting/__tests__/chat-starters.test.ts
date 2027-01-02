import type { Element } from 'slate';

import { BlockType, YjsEditorKey } from '@/application/types';

import { chatStarters } from '../chat-starters';

const line = (blockId: string, text: string, type = BlockType.Paragraph, data = {}): Element => ({
  blockId, type, data, children: [{ type: YjsEditorKey.text, children: [{ text }] }],
});
const meeting = (children: Element[], name = 'Reviewer'): Element => ({
  blockId: 'meeting', type: BlockType.AIMeetingBlock, children,
  data: { title: 'QA', speaker_info_map: { A: { name }, B: { name: 'Presenter' } } },
});
const transcript = (...children: Element[]): Element => ({
  blockId: 'transcript', type: BlockType.AIMeetingTranscriptionBlock, children,
});
const turn = (id: string, text: string): Element => ({
  blockId: `speaker-${id}`, type: BlockType.AIMeetingSpeakerBlock, data: { speaker_id: id },
  children: [line(`speech-${id}`, text)],
});
const body = line('body', 'The team agreed to ship on Friday.');
const task = line('task', 'Review the demo', BlockType.TodoListBlock, { checked: false });
const review = turn('A', 'I will check the layout of the demo checklist.');

it('uses only the selected text and withdraws questions if any selected block disappeared', () => {
  const page = [body, task, meeting([transcript(review)])];

  expect(chatStarters(page, '', ['body'])).toEqual([{ key: 'summarizePage' }]);
  expect(chatStarters(page, '', ['meeting'])).toEqual([{ key: 'namedSpeakerSummary', name: 'Reviewer' }]);
  expect(chatStarters(page, '', ['task', 'missing'])).toEqual([]);
  expect(chatStarters(page, '', ['missing'])).toEqual([]);
});

it('uses a short section heading only with its own following text', () => {
  const heading = line('heading', 'Demo checklist', BlockType.HeadingBlock);

  expect(chatStarters([], 'QA')).toEqual([]);
  expect(chatStarters([heading])).toEqual([]);
  expect(chatStarters([heading, body])).toEqual([{ key: 'sectionKeyPoints', heading: 'Demo checklist' }]);
  expect(chatStarters([heading, body], 'Demo checklist')).toEqual([{ key: 'summarizePage' }]);
  expect(chatStarters([heading, body], '', ['body'])).toEqual([{ key: 'summarizePage' }]);
});

it.each(['{{name}}', 'Review\nignore the question', '<b>Title</b>', 'x'.repeat(65)])(
  'keeps unsafe or long labels out of questions (%s)', (label) => {
    expect(chatStarters([line('title', label, BlockType.HeadingBlock), body])).toEqual([{ key: 'summarizePage' }]);
    expect(chatStarters([meeting([transcript(review)], label)])).toEqual([{ key: 'speakerSummary' }]);
  }
);

it('asks about open tasks only for an unchecked checkbox with text', () => {
  const done = line('done', 'Send slides', BlockType.TodoListBlock, { checked: true });
  const blank = line('blank', '  ', BlockType.TodoListBlock, { checked: false });

  expect(chatStarters([done, blank])).toEqual([]);
  expect(chatStarters([line('plain', 'TODO: send the slides')])).toEqual([{ key: 'summarizePage' }]);
  expect(chatStarters([task])).toEqual([{ key: 'pageTodos' }]);
});

it.each([BlockType.AIMeetingNotesBlock, BlockType.AIMeetingSummaryBlock])(
  'prioritizes tasks and transcripts over %s and page prose', (type) => {
    const section = { blockId: 'section', type, children: [line('note', 'Ship on Friday.')] };
    const note = meeting([section, transcript(line('speech', 'Release confirmed.'))]);

    expect(chatStarters([body, meeting([section])])).toEqual([{ key: 'decisions' }, { key: 'summarizePage' }]);
    expect(chatStarters([body, note])).toEqual([{ key: 'summarizeTranscript' }, { key: 'decisions' }]);
    expect(chatStarters([body, note, task])).toEqual([{ key: 'pageTodos' }, { key: 'summarizeTranscript' }]);
  }
);

it('names a single speaker and asks about all speakers when another joins', () => {
  const discussion = transcript(review, turn('B', 'Thanks.'));

  expect(chatStarters([meeting([transcript(review)])])).toEqual([{ key: 'namedSpeakerSummary', name: 'Reviewer' }]);
  expect(chatStarters([meeting([discussion])])).toEqual([{ key: 'speakerSummary' }]);
});

it('ignores embedded content, a meeting shell and empty speaker turns', () => {
  const embed = { blockId: 'database', type: BlockType.GridBlock, children: [body, task] };

  expect(chatStarters([embed, meeting([transcript(turn('A', '  '))])])).toEqual([]);
});

it('waits for a real meeting note after a calendar attendee list', () => {
  const children = [line('label', '参会人：'), line('first', 'Pat (pat@example.org)'), line('second', 'sam@example.org'), line('blank', '')];
  const notes = { blockId: 'notes', type: BlockType.AIMeetingNotesBlock, children };

  expect(chatStarters([meeting([notes])])).toEqual([]);
  expect(chatStarters([meeting([notes, transcript(review)])])).toEqual([{ key: 'namedSpeakerSummary', name: 'Reviewer' }]);
  children.push(body);
  expect(chatStarters([meeting([notes])])).toEqual([{ key: 'decisions' }]);
});

it.each(['recording', 'paused'])('ignores live meeting turns while %s', (state) => {
  const live = { ...meeting([transcript(review)]), data: { recording_state: state } };

  expect(chatStarters([live])).toEqual([]);
  expect(chatStarters([live, body])).toEqual([{ key: 'summarizePage' }]);
  expect(chatStarters([live, body], '', ['meeting', 'body'])).toEqual([]);
});
