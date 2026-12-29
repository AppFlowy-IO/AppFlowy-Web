import {
  chatMentionRefusalReason,
  chatMentionRefusals,
  chatMentionTarget,
  chatMentionTargetKey,
  sameChatMentionTarget,
} from '@/components/chat/lib/mention-refusals';
import { type SerializedQuestion, withCarriedPages } from '@/components/chat/lib/mentions';
import {
  boxQuestion,
  EMPTY_QUESTION,
  messageMentions,
  questionAfterSent,
  questionGivenBack,
  questionWithoutMention,
  refusedQuestionMentions,
  sameQuestion,
  textQuestion,
} from '@/components/chat/lib/question-draft';
import type { ChatMention, ChatMentionRefusal } from '@/components/chat/types/mention';

const PLAN = '11111111-1111-4111-8111-111111111111';
const ROADMAP = '33333333-3333-4333-8333-333333333333';
const ANNIE = '22222222-2222-4222-8222-222222222222';

const plan = (start: number): ChatMention => ({ type: 'page', view_id: PLAN, start, end: start + 8 });
const roadmap = (start: number): ChatMention => ({ type: 'page', view_id: ROADMAP, start, end: start + 8 });
const annie = (start: number): ChatMention => ({ type: 'person', person_id: ANNIE, start, end: start + 10 });

// '@Q3 Plan' is 0 to 8 and '@Annie Lee' is 18 to 28.
const question: SerializedQuestion = {
  content: '@Q3 Plan what did @Annie Lee commit to?',
  mentions: [plan(0), annie(18)],
};

describe('a box compared with another', () => {
  it('is the same when the text and every pill are', () => {
    expect(sameQuestion(question, { content: question.content, mentions: [plan(0), annie(18)] })).toBe(true);
    expect(sameQuestion(EMPTY_QUESTION, textQuestion(''))).toBe(true);
  });

  it.each<[string, SerializedQuestion]>([
    ['other text', { content: `${question.content} `, mentions: question.mentions }],
    ['a pill less', { content: question.content, mentions: [plan(0)] }],
    ['a pill for another page', { content: question.content, mentions: [roadmap(0), annie(18)] }],
    ['a pill for a person where a page was', { content: question.content, mentions: [annie(0), annie(18)] }],
    ['a pill in another place', { content: question.content, mentions: [plan(0), annie(19)] }],
  ])('differs by %s', (_difference, other) => {
    expect(sameQuestion(question, other)).toBe(false);
  });
});

describe('a question put in the box', () => {
  it('keeps the mentions that sit in its text and leaves out the pages it only carries', () => {
    expect(boxQuestion(question.content, [...question.mentions, { type: 'page', view_id: ROADMAP }])).toEqual(question);
  });

  it.each<[string, ChatMention[]]>([
    ['is not on an "@"', [{ type: 'page', view_id: PLAN, start: 1, end: 8 }]],
    ['runs past the text', [{ type: 'page', view_id: PLAN, start: 0, end: 80 }]],
    ['is out of order', [annie(18), plan(0)]],
  ])('is plain text when a range %s', (_fault, mentions) => {
    expect(boxQuestion(question.content, mentions)).toEqual(textQuestion(question.content));
  });
});

describe('the box once its question is in the chat', () => {
  it('is empty when nothing was typed since', () => {
    expect(questionAfterSent(question, question)).toEqual(EMPTY_QUESTION);
  });

  it('keeps what was typed after the question, with its pills moved to the new text', () => {
    const draft = { content: `${question.content}\nand @Q3 Plan?`, mentions: [...question.mentions, plan(44)] };

    expect(draft.content.slice(44, 52)).toBe('@Q3 Plan');
    expect(questionAfterSent(draft, question)).toEqual({ content: '\nand @Q3 Plan?', mentions: [plan(5)] });
  });

  it('ignores the pages a sent question only carried', () => {
    const sent = { content: 'why?', mentions: [{ type: 'page', view_id: ROADMAP } as ChatMention] };

    expect(questionAfterSent(textQuestion('why? and how?'), sent)).toEqual(textQuestion(' and how?'));
  });

  it.each<[string, SerializedQuestion]>([
    ['its text changed', { content: `Dear ${question.content}`, mentions: [plan(5), annie(23)] }],
    ['a pill of the question was taken out', { content: question.content, mentions: [annie(18)] }],
    ['a pill of the question names another page', { content: question.content, mentions: [roadmap(0), annie(18)] }],
    ['a pill was added inside the sent text', { content: question.content, mentions: [plan(0), annie(18), plan(30)] }],
  ])('stays as it is when %s', (_change, draft) => {
    expect(questionAfterSent(draft, question)).toBe(draft);
  });

  it('stays as it is when a pill reaches over the end of a sent question that had none there', () => {
    const sent = textQuestion('see @Ann');
    const draft = {
      content: 'see @Anna',
      mentions: [{ type: 'person', person_id: ANNIE, start: 4, end: 9 } as ChatMention],
    };

    expect(questionAfterSent(draft, sent)).toBe(draft);
  });
});

describe('a question the chat gave back', () => {
  it('is the whole box when nothing was typed since', () => {
    expect(questionGivenBack(question, EMPTY_QUESTION)).toEqual(question);
  });

  it('goes above what was typed since, whose pills move down with their text', () => {
    const draft = { content: 'ask @Annie Lee', mentions: [annie(4)] };
    const box = questionGivenBack(question, draft);

    expect(box).toEqual({ content: `${question.content}\nask @Annie Lee`, mentions: [plan(0), annie(18), annie(44)] });
    expect(box.content.slice(44, 54)).toBe('@Annie Lee');
  });

  it('comes back without the pages it only carried', () => {
    const sent = {
      content: question.content,
      mentions: [...question.mentions, { type: 'page', view_id: ROADMAP } as ChatMention],
    };

    expect(questionGivenBack(sent, EMPTY_QUESTION)).toEqual(question);
  });
});

describe('what the server refused', () => {
  const sent: ChatMention[] = [plan(0), annie(18), roadmap(30), plan(40), { type: 'page', view_id: ROADMAP }];

  it('is kept by the page or person, once each, with the first reason', () => {
    expect(
      chatMentionRefusals(sent, [
        { index: 0, reason: 'not_shared' },
        { index: 1, reason: 'not_member' },
        { index: 3, reason: 'unavailable' },
        { index: 9, reason: 'unavailable' },
      ])
    ).toEqual([
      { target: { type: 'page', view_id: PLAN }, reason: 'not_shared' },
      { target: { type: 'person', person_id: ANNIE }, reason: 'not_member' },
    ]);
  });

  it('names a page the question only carried', () => {
    expect(chatMentionRefusals(sent, [{ index: 4, reason: 'unavailable' }])).toEqual([
      { target: { type: 'page', view_id: ROADMAP }, reason: 'unavailable' },
    ]);
  });

  it('tells a page from a person with the same id', () => {
    const page = { type: 'page', view_id: PLAN } as const;
    const person = { type: 'person', person_id: PLAN } as const;

    expect(sameChatMentionTarget(page, person)).toBe(false);
    expect(sameChatMentionTarget(person, page)).toBe(false);
    expect(sameChatMentionTarget(page, chatMentionTarget(plan(4)))).toBe(true);
    expect(chatMentionTarget(annie(4))).toEqual({ type: 'person', person_id: ANNIE });
  });

  it('gives the reason for what was refused, and none for anything else', () => {
    const refusals = chatMentionRefusals(sent, [{ index: 0, reason: 'not_shared' }]);

    expect(chatMentionRefusalReason(refusals, { type: 'page', view_id: PLAN })).toBe('not_shared');
    expect(chatMentionRefusalReason(refusals, { type: 'page', view_id: ROADMAP })).toBeUndefined();
    expect(chatMentionRefusalReason(refusals, { type: 'person', person_id: ANNIE })).toBeUndefined();
    expect(chatMentionRefusalReason([], { type: 'page', view_id: PLAN })).toBeUndefined();
  });

  it('refuses every page of a chat where pages cannot be mentioned, and no person', () => {
    const refusals = chatMentionRefusals(sent, [{ index: 0, reason: 'unsupported' }]);

    expect(chatMentionRefusalReason(refusals, { type: 'page', view_id: PLAN })).toBe('unsupported');
    expect(chatMentionRefusalReason(refusals, { type: 'page', view_id: ROADMAP })).toBe('unsupported');
    expect(chatMentionRefusalReason(refusals, { type: 'person', person_id: ANNIE })).toBeUndefined();
  });

  it('keeps the reason given for a page itself over the one given for the chat', () => {
    const refusals: ChatMentionRefusal[] = [
      { target: { type: 'page', view_id: PLAN }, reason: 'unsupported' },
      { target: { type: 'page', view_id: ROADMAP }, reason: 'unavailable' },
    ];

    expect(chatMentionRefusalReason(refusals, { type: 'page', view_id: ROADMAP })).toBe('unavailable');
  });
});

describe('the refused mentions of a box', () => {
  const draft: SerializedQuestion = {
    content: '@Q3 Plan and @Q3 Plan with @Annie Lee and @Roadmap',
    mentions: [plan(0), plan(13), annie(27), { type: 'page', view_id: ROADMAP, start: 42, end: 50 }],
  };
  const refusals: ChatMentionRefusal[] = [
    { target: { type: 'page', view_id: ROADMAP }, reason: 'unavailable' },
    { target: { type: 'page', view_id: PLAN }, reason: 'not_shared' },
  ];

  it('are listed once each, in reading order, with the label on the pill', () => {
    expect(refusedQuestionMentions(draft, refusals)).toEqual([
      { target: { type: 'page', view_id: PLAN }, label: 'Q3 Plan', reason: 'not_shared' },
      { target: { type: 'page', view_id: ROADMAP }, label: 'Roadmap', reason: 'unavailable' },
    ]);
  });

  it('are none when nothing was refused, or the refused page is gone from the box', () => {
    expect(refusedQuestionMentions(draft, [])).toEqual([]);
    expect(refusedQuestionMentions(textQuestion('@Q3 Plan typed by hand'), refusals)).toEqual([]);
  });

  it.each<[string, SerializedQuestion, string, ChatMention[]]>([
    ['between words', { content: 'read @Q3 Plan now', mentions: [plan(5)] }, 'read now', []],
    ['at the start', { content: '@Q3 Plan now', mentions: [plan(0)] }, 'now', []],
    ['at the end', { content: 'read @Q3 Plan', mentions: [plan(5)] }, 'read ', []],
    ['inside a word', { content: 'pre@Q3 Plan now', mentions: [plan(3)] }, 'pre now', []],
    ['after a line break', { content: 'read\n@Q3 Plan now', mentions: [plan(5)] }, 'read\nnow', []],
    ['twice, beside each other', { content: '@Q3 Plan @Q3 Plan', mentions: [plan(0), plan(9)] }, '', []],
    [
      'before another pill',
      { content: 'read @Q3 Plan @Annie Lee now', mentions: [plan(5), annie(14)] },
      'read @Annie Lee now',
      [annie(5)],
    ],
    [
      'after another pill',
      { content: '@Annie Lee @Q3 Plan now', mentions: [annie(0), plan(11)] },
      '@Annie Lee now',
      [annie(0)],
    ],
  ])('leave the words around them in order when one is taken out %s', (_place, box, content, mentions) => {
    expect(questionWithoutMention(box, { type: 'page', view_id: PLAN })).toEqual({ content, mentions });
  });

  it('leave a box alone that mentions them nowhere, or whose ranges do not fit', () => {
    const other = { content: 'read @Annie Lee', mentions: [annie(5)] };
    const broken = { content: 'read', mentions: [plan(0)] };

    expect(questionWithoutMention(other, { type: 'page', view_id: PLAN })).toEqual(other);
    expect(questionWithoutMention(broken, { type: 'page', view_id: PLAN })).toBe(broken);
  });
});

describe('the pages and people that a message lists as its own', () => {
  const NOTES = '55555555-5555-4555-8555-555555555555';
  const page = (viewId: string) => ({ type: 'page', view_id: viewId }) as const;
  const person = { type: 'person', person_id: ANNIE } as const;

  it('are the pages of its text, the pages it carries, then the people, with the label the box shows', () => {
    // '@Annie Lee' is 0 to 10, '@Roadmap' is 14 to 22 and '@Q3 Plan' is 26 to 34.
    const box: SerializedQuestion = {
      content: '@Annie Lee is @Roadmap or @Q3 Plan right?',
      mentions: [annie(0), roadmap(14), plan(26)],
    };
    const message = { content: box.content, mentions: withCarriedPages(box.mentions, [NOTES]) };

    expect(messageMentions(message)).toEqual([
      { target: page(ROADMAP), label: '@Roadmap', carried: false },
      { target: page(PLAN), label: '@Q3 Plan', carried: false },
      { target: page(NOTES), label: '', carried: true },
      { target: person, label: '@Annie Lee', carried: false },
    ]);
  });

  it('are each listed once, however often the message mentions them', () => {
    const message: SerializedQuestion = {
      content: '@Q3 Plan @Annie Lee @Q3 Plan @Annie Lee',
      mentions: [plan(0), annie(9), plan(20), annie(29), page(NOTES), page(NOTES)],
    };

    expect(messageMentions(message).map(({ target }) => chatMentionTargetKey(target))).toEqual([
      `page:${PLAN}`,
      `page:${NOTES}`,
      `person:${ANNIE}`,
    ]);
  });

  it('list a page in the text alone when a message has it there and carries it too', () => {
    // A list that was not made for sending: the carried entry comes first.
    const message: SerializedQuestion = { content: 'read @Q3 Plan', mentions: [page(PLAN), plan(5)] };

    expect(messageMentions(message)).toEqual([{ target: page(PLAN), label: '@Q3 Plan', carried: false }]);
  });

  it('are the carried pages alone for a message whose text mentions nothing', () => {
    expect(messageMentions({ content: 'What about hiring?', mentions: withCarriedPages([], [PLAN, NOTES]) })).toEqual([
      { target: page(PLAN), label: '', carried: true },
      { target: page(NOTES), label: '', carried: true },
    ]);
    expect(messageMentions(EMPTY_QUESTION)).toEqual([]);
    expect(messageMentions(textQuestion('mail @ noon'))).toEqual([]);
  });

  it('leave out a person without a place in the text, whom no message can carry', () => {
    expect(messageMentions({ content: 'hello', mentions: [{ type: 'person', person_id: ANNIE }] })).toEqual([]);
  });
});

describe('the key of what a mention names', () => {
  it('is the same for every mention of one page or person, and tells a page from a person', () => {
    expect(chatMentionTargetKey(plan(0))).toBe(chatMentionTargetKey({ type: 'page', view_id: PLAN }));
    expect(chatMentionTargetKey(plan(0))).not.toBe(chatMentionTargetKey(roadmap(0)));
    // A page and a person could have the same id. They are told apart all the same.
    expect(chatMentionTargetKey({ type: 'page', view_id: ANNIE })).not.toBe(chatMentionTargetKey(annie(0)));
  });
});
