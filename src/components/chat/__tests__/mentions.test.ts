import {
  carriedPageIds,
  chatNameFromQuestion,
  mentionedPageIds,
  mentionedPersonIds,
  readQuestionMentions,
  splitQuestionContent,
} from '@/components/chat/lib/mentions';
import { type ChatMention } from '@/components/chat/types/mention';
import { AuthorType, type ChatMessage } from '@/components/chat/types/request';

const uuid = (kind: number, n: number) => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const pageId = (n: number) => uuid(1, n);
const personId = (n: number) => uuid(2, n);
const [plan, roadmap, notes] = [pageId(1), pageId(2), pageId(3)];
const [annie, eva] = [personId(1), personId(2)];

const page = (viewId: string, start?: number, end?: number): ChatMention =>
  start === undefined ? { type: 'page', view_id: viewId } : { type: 'page', view_id: viewId, start, end };
const person = (id: string, start?: number, end?: number): ChatMention =>
  start === undefined ? { type: 'person', person_id: id } : { type: 'person', person_id: id, start, end };

// The example of the wire contract: two mentions and the text around them.
const question = '@Q3 Plan what did @Annie Lee commit to?';
const questionMentions = [page(plan, 0, 8), person(annie, 18, 28)];

function stored(mentions: unknown): Pick<ChatMessage, 'author'> {
  return { author: { author_type: AuthorType.Human, author_uuid: annie, meta: { mentions } } };
}

describe('reading the mentions stored with a question', () => {
  it('reads pages and people with their ranges, and carried pages without one', () => {
    const mentions = [...questionMentions, page(roadmap)];

    expect(readQuestionMentions(stored(mentions))).toStrictEqual(mentions);
  });

  it('reads an explicit null range as no range', () => {
    expect(readQuestionMentions(stored([{ type: 'page', view_id: plan, start: null, end: null }]))).toStrictEqual([
      page(plan),
    ]);
  });

  it('gives each id the spelling the workspace uses', () => {
    const entries = [
      { type: 'page', view_id: plan.toUpperCase() },
      { type: 'person', person_id: annie.replace(/-/g, ''), start: 0, end: 4 },
    ];

    expect(readQuestionMentions(stored(entries))).toStrictEqual([page(plan), person(annie, 0, 4)]);
  });

  it('ignores what else the server stored with an entry', () => {
    expect(
      readQuestionMentions(stored([{ type: 'page', view_id: plan, title: 'Q3 Plan', start: 0, end: 8 }]))
    ).toStrictEqual([page(plan, 0, 8)]);
  });

  it.each<[string, unknown]>([
    ['no list', undefined],
    ['null', null],
    ['an object', { 0: page(plan) }],
    ['a string', 'page'],
    ['a number', 3],
  ])('reads %s as no mentions', (_name, mentions) => {
    expect(readQuestionMentions(stored(mentions))).toEqual([]);
  });

  it.each<[string, unknown]>([
    ['an entry that is not an object', 'page'],
    ['a null entry', null],
    ['a list as an entry', [page(plan)]],
    ['a kind this client does not know', { type: 'date', date: '2026-12-12', start: 0, end: 4 }],
    ['no kind', { view_id: plan }],
    ['a page without an id', { type: 'page', start: 0, end: 4 }],
    ['a page with the id of a person entry', { type: 'page', person_id: annie }],
    ['an id that is not a UUID', { type: 'page', view_id: 'plan' }],
    ['an id that is not a string', { type: 'page', view_id: 7 }],
    ['half a range', { type: 'page', view_id: plan, start: 0 }],
    ['the other half of a range', { type: 'page', view_id: plan, end: 4 }],
    ['a negative offset', { type: 'page', view_id: plan, start: -1, end: 4 }],
    ['a fractional offset', { type: 'page', view_id: plan, start: 0, end: 4.5 }],
    ['an offset that is text', { type: 'page', view_id: plan, start: '0', end: '4' }],
    ['an offset too large to be exact', { type: 'page', view_id: plan, start: 0, end: 2 ** 53 }],
    ['a person without a range', { type: 'person', person_id: annie }],
    ['a person without an id', { type: 'person', start: 0, end: 4 }],
  ])('drops the whole list for %s', (_name, entry) => {
    expect(readQuestionMentions(stored([entry]))).toEqual([]);
    // A list that cannot be read in full is not read in part.
    expect(readQuestionMentions(stored([page(plan, 0, 8), entry, person(annie, 18, 28)]))).toEqual([]);
  });

  it('never throws for a message it cannot read', () => {
    const broken = [{}, { author: null }, { author: { meta: null } }, { author: { meta: 'mentions' } }];

    for (const message of broken) {
      expect(readQuestionMentions(message as unknown as ChatMessage)).toEqual([]);
    }

    expect(readQuestionMentions({ author: { author_type: AuthorType.Human, author_uuid: annie } })).toEqual([]);
  });
});

describe('cutting a sent question into text and mentions', () => {
  it('cuts the question at the ranges of its mentions', () => {
    expect(splitQuestionContent(question, questionMentions)).toEqual([
      { kind: 'mention', text: '@Q3 Plan', mention: questionMentions[0], index: 0 },
      { kind: 'text', text: ' what did ' },
      { kind: 'mention', text: '@Annie Lee', mention: questionMentions[1], index: 1 },
      { kind: 'text', text: ' commit to?' },
    ]);
  });

  it('counts emoji and other characters outside the basic plane as two units each', () => {
    // 😀, 🚀 and 𠮷 each take two UTF-16 units; 野 takes one.
    const content = '😀 @Plan 🚀 x @𠮷野 y';
    const mentions = [page(plan, 3, 11), person(annie, 14, 18)];

    expect(content).toHaveLength(20);
    expect(splitQuestionContent(content, mentions)).toEqual([
      { kind: 'text', text: '😀 ' },
      { kind: 'mention', text: '@Plan 🚀', mention: mentions[0], index: 0 },
      { kind: 'text', text: ' x ' },
      { kind: 'mention', text: '@𠮷野', mention: mentions[1], index: 1 },
      { kind: 'text', text: ' y' },
    ]);
  });

  it('keeps the line breaks of the text around a mention', () => {
    const content = 'First line\n@Plan\r\nlast line\n';
    const mentions = [page(plan, 11, 16)];

    expect(splitQuestionContent(content, mentions)).toEqual([
      { kind: 'text', text: 'First line\n' },
      { kind: 'mention', text: '@Plan', mention: mentions[0], index: 0 },
      { kind: 'text', text: '\r\nlast line\n' },
    ]);
  });

  it('accepts mentions that touch each other and one that ends the question', () => {
    const mentions = [page(plan, 0, 2), person(annie, 2, 4)];

    expect(splitQuestionContent('@A@B', mentions)).toEqual([
      { kind: 'mention', text: '@A', mention: mentions[0], index: 0 },
      { kind: 'mention', text: '@B', mention: mentions[1], index: 1 },
    ]);
  });

  it('gives carried pages no place in the text, and names each mention by its place in the list', () => {
    const mentions = [page(roadmap), page(plan, 4, 9), page(notes)];

    expect(splitQuestionContent('See @Plan', mentions)).toEqual([
      { kind: 'text', text: 'See ' },
      { kind: 'mention', text: '@Plan', mention: mentions[1], index: 1 },
    ]);
  });

  it('leaves a question without mentions as one piece of text', () => {
    expect(splitQuestionContent('mail me @ noon', [])).toEqual([{ kind: 'text', text: 'mail me @ noon' }]);
    expect(splitQuestionContent('mail me @ noon', [page(plan)])).toEqual([{ kind: 'text', text: 'mail me @ noon' }]);
    expect(splitQuestionContent('', [])).toEqual([]);
  });

  it.each<[string, string, ChatMention[]]>([
    ['ranges out of order', '@A and @B', [page(plan, 7, 9), page(roadmap, 0, 2)]],
    ['ranges that overlap', '@Annie Lee', [person(annie, 0, 6), person(eva, 5, 10)]],
    ['the same range twice', '@Plan', [page(plan, 0, 5), page(plan, 0, 5)]],
    ['a range past the end', '@Plan', [page(plan, 0, 6)]],
    ['a range that starts past the end', '@Plan', [page(plan, 9, 12)]],
    ['an empty range', '@Plan', [page(plan, 0, 0)]],
    ['a reversed range', '@Plan', [page(plan, 5, 0)]],
    ['a negative start', '@Plan', [page(plan, -1, 5)]],
    ['a fractional end', '@Plan', [page(plan, 0, 4.5)]],
    ['a range that does not start at an @', 'See @Plan', [page(plan, 3, 9)]],
    ['a range over typed text', 'See Plan', [page(plan, 4, 8)]],
    ['an end between the two units of an emoji', '@a😀', [page(plan, 0, 3)]],
    ['a start between the two units of an emoji', '😀@a', [page(plan, 1, 4)]],
    ['a line feed in a label', '@Q3\nPlan', [page(plan, 0, 8)]],
    ['a carriage return in a label', '@Q3\rPlan', [page(plan, 0, 8)]],
    ['a label that ends with its line break', '@Plan\n', [page(plan, 0, 6)]],
    ['half a range', '@Plan', [{ type: 'page', view_id: plan, start: 0 }]],
    ['a person without a range', '@Annie', [person(annie)]],
  ])('shows the whole question as plain text for %s', (_name, content, mentions) => {
    expect(splitQuestionContent(content, mentions)).toBeNull();
  });

  it('shows the whole question as plain text when one range of several is bad', () => {
    expect(splitQuestionContent(question, [page(plan, 0, 8), person(annie, 18, 99)])).toBeNull();
    expect(splitQuestionContent(question, [page(plan, 1, 8), person(annie, 18, 28)])).toBeNull();
  });
});

describe('the pages and people of a question', () => {
  const mentions = [
    page(notes),
    page(plan, 0, 5),
    person(annie, 6, 12),
    page(plan, 13, 18),
    person(eva, 19, 23),
    person(annie, 24, 30),
    page(roadmap),
    page(notes),
    page(plan),
  ];

  it('lists the carried pages once each, in the order sent', () => {
    expect(carriedPageIds(mentions)).toEqual([notes, roadmap, plan]);
    expect(carriedPageIds(questionMentions)).toEqual([]);
  });

  it('lists every mentioned page once, in the text or carried', () => {
    expect(mentionedPageIds(mentions)).toEqual([notes, plan, roadmap]);
    expect(mentionedPageIds([person(annie, 0, 6)])).toEqual([]);
  });

  it('lists every mentioned person once', () => {
    expect(mentionedPersonIds(mentions)).toEqual([annie, eva]);
    expect(mentionedPersonIds([page(plan)])).toEqual([]);
  });
});

describe('the name a chat takes from its first question', () => {
  it('drops the @ of each mention and keeps the rest', () => {
    expect(chatNameFromQuestion(question, questionMentions)).toBe('Q3 Plan what did Annie Lee commit to?');
  });

  it('keeps an @ that the sender typed', () => {
    const content = 'mail @ noon about @Plan 😀 @home';

    expect(chatNameFromQuestion(content, [page(plan, 18, 23)])).toBe('mail @ noon about Plan 😀 @home');
  });

  it('keeps the question as it is without mentions in the text', () => {
    expect(chatNameFromQuestion('@Plan is late', [])).toBe('@Plan is late');
    expect(chatNameFromQuestion('What is late?', [page(plan)])).toBe('What is late?');
  });

  it('keeps the question as it is when a range is bad', () => {
    expect(chatNameFromQuestion(question, [page(plan, 0, 8), person(annie, 17, 28)])).toBe(question);
  });
});
