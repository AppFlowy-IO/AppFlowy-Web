import {
  carriedPageIds,
  chatMentionCapability,
  chatNameFromQuestion,
  type ComposerSegment,
  findChatMentionProblem,
  mentionedPageIds,
  mentionedPersonIds,
  readQuestionMentions,
  serializeComposerSegments,
  sourcesChipCounts,
  sourcesChipLabel,
  splitQuestionContent,
  withCarriedPages,
} from '@/components/chat/lib/mentions';
import {
  type ChatMention,
  type ChatMentionCapability,
  MAX_CHAT_MENTION_PAGES,
  MAX_CHAT_MENTION_PEOPLE,
  MAX_CHAT_MENTION_SPAN_UTF16,
  MAX_CHAT_MENTIONS,
} from '@/components/chat/types/mention';
import { AuthorType, type ChatMessage, type ChatSourceMode } from '@/components/chat/types/request';

const uuid = (kind: number, n: number) => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const pageId = (n: number) => uuid(1, n);
const personId = (n: number) => uuid(2, n);
const [plan, roadmap, notes] = [pageId(1), pageId(2), pageId(3)];
const [annie, eva] = [personId(1), personId(2)];

const page = (viewId: string, start?: number, end?: number): ChatMention =>
  start === undefined ? { type: 'page', view_id: viewId } : { type: 'page', view_id: viewId, start, end };
const person = (id: string, start?: number, end?: number): ChatMention =>
  start === undefined ? { type: 'person', person_id: id } : { type: 'person', person_id: id, start, end };

const text = (value: string): ComposerSegment => ({ kind: 'text', text: value });
const pagePill = (viewId: string, label: string): ComposerSegment => ({ kind: 'page', viewId, label });
const personPill = (id: string, label: string): ComposerSegment => ({ kind: 'person', personId: id, label });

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

describe('the @ menu a chat may show', () => {
  type Settings = Parameters<typeof chatMentionCapability>[0];

  it.each<[string, Settings]>([
    ['settings that are not read yet', null],
    ['no settings', undefined],
    ['a server without chat mentions', {}],
  ])('offers nothing with %s', (_name, settings) => {
    expect(chatMentionCapability(settings)).toEqual({ pages: false, people: false });
  });

  it.each<ChatMentionCapability>([
    { pages: true, people: true },
    { pages: false, people: true },
    { pages: true, people: false },
    { pages: false, people: false },
  ])('offers what the server allows: %p', (mentions) => {
    expect(chatMentionCapability({ mentions })).toEqual(mentions);
  });

  it.each<{ mentions: unknown }>([
    { mentions: null },
    { mentions: 'yes' },
    { mentions: true },
    { mentions: 7 },
    { mentions: [true, true] },
    { mentions: { pages: 'true', people: 1 } },
    { mentions: { people: null } },
  ])('offers nothing for a capability it cannot read: $mentions', (settings) => {
    expect(chatMentionCapability(settings as Settings)).toEqual({ pages: false, people: false });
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

describe('the sources chip beside Send', () => {
  const words = { all: 'All', off: 'Off' };
  const saved = [pageId(11), pageId(12), pageId(13)];
  const twoPages = [page(plan, 0, 5), page(roadmap, 6, 14)];

  it.each<[string, ChatSourceMode, string, string[], ChatMention[]]>([
    ['3', 'selected', 'no mentions', saved, []],
    ['3 + 2', 'selected', 'two pages outside the sources', saved, twoPages],
    ['3 + 1', 'selected', 'a saved page and another page', saved, [page(saved[0], 0, 5), page(plan, 6, 11)]],
    ['3', 'selected', 'pages the sources already hold', saved, [page(saved[0], 0, 5), page(saved[2])]],
    ['0', 'selected', 'no sources and no mentions', [], []],
    ['0 + 1', 'selected', 'no sources and a carried page', [], [page(plan)]],
    ['2', 'inherited_parent', 'no mentions', saved.slice(0, 2), []],
    ['2 + 2', 'inherited_parent', 'two pages outside the sources', saved.slice(0, 2), twoPages],
    ['2', 'inherited_parent', 'a page the sources already hold', saved.slice(0, 2), [page(saved[1], 0, 5)]],
    ['All', 'workspace', 'no mentions', [], []],
    ['All + 2', 'workspace', 'two pages', [], twoPages],
    ['Off', 'none', 'no mentions', [], []],
    ['Off + 2', 'none', 'two pages', [], twoPages],
  ])('shows %s in %s mode with %s', (label, mode, _mentioned, savedSourceIds, mentions) => {
    expect(sourcesChipLabel({ mode, savedSourceIds, mentions, words })).toBe(label);
  });

  it.each<[string, ChatSourceMode, string[]]>([
    ['3', 'selected', saved],
    ['All', 'workspace', []],
    ['Off', 'none', []],
  ])('never counts people: %s in %s mode', (label, mode, savedSourceIds) => {
    const mentions = [person(annie, 0, 6), person(eva, 7, 11)];

    expect(sourcesChipLabel({ mode, savedSourceIds, mentions, words })).toBe(label);
  });

  it('counts a page once, however often the message mentions it', () => {
    const mentions = [page(plan, 0, 5), page(plan, 6, 11), page(roadmap), page(roadmap, 12, 20), person(annie, 21, 27)];

    expect(sourcesChipLabel({ mode: 'workspace', savedSourceIds: [], mentions, words })).toBe('All + 2');
    expect(sourcesChipLabel({ mode: 'selected', savedSourceIds: saved, mentions, words })).toBe('3 + 2');
  });

  it('counts carried pages like pages mentioned in the text', () => {
    expect(sourcesChipLabel({ mode: 'none', savedSourceIds: [], mentions: [page(plan), page(notes)], words })).toBe(
      'Off + 2'
    );
  });

  it('counts each saved source once, from a list or a set', () => {
    const mentions = [page(plan)];

    expect(sourcesChipLabel({ mode: 'selected', savedSourceIds: [...saved, saved[0]], mentions, words })).toBe('3 + 1');
    expect(sourcesChipLabel({ mode: 'selected', savedSourceIds: new Set(saved), mentions, words })).toBe('3 + 1');
  });

  it('ignores source ids left over in a chat that reads the whole workspace or nothing', () => {
    expect(sourcesChipLabel({ mode: 'workspace', savedSourceIds: [plan], mentions: [page(plan)], words })).toBe(
      'All + 1'
    );
    expect(sourcesChipLabel({ mode: 'none', savedSourceIds: [plan], mentions: [page(plan)], words })).toBe('Off + 1');
  });

  it.each<[ChatSourceMode, number, number]>([
    ['selected', 3, 1],
    ['inherited_parent', 3, 1],
    ['workspace', 0, 2],
    ['none', 0, 2],
  ])('gives the numbers behind the text in %s mode: %i saved and %i mentioned', (mode, savedCount, mentioned) => {
    // One mentioned page is a saved source, the other is not. The person is never counted.
    const mentions = [page(saved[0], 0, 5), page(plan), person(annie, 6, 12)];

    expect(sourcesChipCounts({ mode, savedSourceIds: saved, mentions })).toStrictEqual({ saved: savedCount, mentioned });
  });

  it('uses the words it is given', () => {
    const french = { all: 'Tout', off: 'Aucune' };

    expect(sourcesChipLabel({ mode: 'workspace', savedSourceIds: [], mentions: twoPages, words: french })).toBe(
      'Tout + 2'
    );
    expect(sourcesChipLabel({ mode: 'none', savedSourceIds: [], mentions: [], words: french })).toBe('Aucune');
  });
});

describe('turning the message box into the question that is sent', () => {
  it('writes each pill as @label and gives its range in the text', () => {
    const segments = [
      pagePill(plan, 'Q3 Plan'),
      text(' what did '),
      personPill(annie, 'Annie Lee'),
      text(' commit to?'),
    ];

    expect(serializeComposerSegments(segments)).toStrictEqual({ content: question, mentions: questionMentions });
  });

  it('counts emoji and other characters outside the basic plane before and inside a label', () => {
    const segments = [
      text('😀👍🏽 see '),
      pagePill(plan, '🚀 Launch 𠮷'),
      text(' with '),
      personPill(annie, '李雷 😀'),
      text('\n👩‍👩‍👧 thanks'),
    ];
    const { content, mentions } = serializeComposerSegments(segments);

    expect(content).toBe('😀👍🏽 see @🚀 Launch 𠮷 with @李雷 😀\n👩‍👩‍👧 thanks');
    expect(mentions).toStrictEqual([page(plan, 11, 24), person(annie, 30, 36)]);
    // The ranges are indexes of the JavaScript string that is sent.
    expect(content.slice(11, 24)).toBe('@🚀 Launch 𠮷');
    expect(content.slice(30, 36)).toBe('@李雷 😀');
    expect(content.indexOf('@')).toBe(11);
    expect(content.lastIndexOf('@')).toBe(30);
  });

  it('sends the text as it was typed, with its spaces and line breaks', () => {
    const segments = [text('  \nLook at '), pagePill(plan, 'Plan'), text('\r\n\n and reply  \n')];
    const { content, mentions } = serializeComposerSegments(segments);

    expect(content).toBe('  \nLook at @Plan\r\n\n and reply  \n');
    expect(mentions).toStrictEqual([page(plan, 11, 16)]);
  });

  it('gives one mention for each pill, in order, also for a page or person picked twice', () => {
    const segments = [
      pagePill(plan, 'Plan'),
      personPill(annie, 'Annie'),
      text(' '),
      pagePill(plan, 'Plan'),
      text(''),
      personPill(annie, 'Annie'),
    ];

    expect(serializeComposerSegments(segments)).toStrictEqual({
      content: '@Plan@Annie @Plan@Annie',
      mentions: [page(plan, 0, 5), person(annie, 5, 11), page(plan, 12, 17), person(annie, 17, 23)],
    });
  });

  it('sends typed text without any mention', () => {
    expect(serializeComposerSegments([text('mail me @ noon')])).toStrictEqual({
      content: 'mail me @ noon',
      mentions: [],
    });
    expect(serializeComposerSegments([])).toStrictEqual({ content: '', mentions: [] });
  });

  it('puts a label with line breaks on one line', () => {
    const { content, mentions } = serializeComposerSegments([pagePill(plan, 'Q3\r\nPlan\n\n2026\rfinal'), text('?')]);

    expect(content).toBe('@Q3 Plan 2026 final?');
    expect(mentions).toStrictEqual([page(plan, 0, 19)]);
    expect(findChatMentionProblem(content, mentions)).toBeNull();
  });

  it('shortens a label that is too long for a mention', () => {
    const { content, mentions } = serializeComposerSegments([pagePill(plan, 'a'.repeat(300)), text(' end')]);

    expect(content).toBe(`@${'a'.repeat(255)}… end`);
    expect(mentions).toStrictEqual([page(plan, 0, MAX_CHAT_MENTION_SPAN_UTF16)]);
    expect(findChatMentionProblem(content, mentions)).toBeNull();
  });

  it('keeps a label that is exactly as long as a mention may be', () => {
    const label = 'a'.repeat(MAX_CHAT_MENTION_SPAN_UTF16 - 1);

    expect(serializeComposerSegments([pagePill(plan, label)]).content).toBe(`@${label}`);
  });

  it('never cuts an emoji in half when it shortens a label', () => {
    // A cut after 255 units would fall between the two units of the 128th emoji.
    const { content, mentions } = serializeComposerSegments([personPill(annie, '😀'.repeat(200)), text('😀')]);

    expect(content).toBe(`@${'😀'.repeat(127)}…😀`);
    expect(mentions).toStrictEqual([person(annie, 0, 256)]);
    expect(findChatMentionProblem(content, mentions)).toBeNull();
    expect(splitQuestionContent(content, mentions)).toEqual([
      { kind: 'mention', text: `@${'😀'.repeat(127)}…`, mention: mentions[0], index: 0 },
      { kind: 'text', text: '😀' },
    ]);
  });

  it('gives back the same pills and text when the sent question is cut again', () => {
    const segments = [text('😀 '), pagePill(plan, 'Plan 🚀'), text('\nand '), personPill(annie, '𠮷野'), text(' ✅')];
    const { content, mentions: inText } = serializeComposerSegments(segments);
    const mentions = withCarriedPages(inText, [notes]);
    const runs = splitQuestionContent(content, mentions) ?? [];
    const restored = runs.map((run): ComposerSegment => {
      if (run.kind === 'text') return text(run.text);
      const label = run.text.slice(1);

      return run.mention.type === 'page'
        ? pagePill(run.mention.view_id, label)
        : personPill(run.mention.person_id, label);
    });

    expect(restored).toEqual(segments);
    expect(carriedPageIds(mentions)).toEqual([notes]);
  });
});

describe('the pages a question carries from the one before it', () => {
  it('follow the mentions of the text without a range, each once', () => {
    const { content, mentions } = serializeComposerSegments([text('Compare '), pagePill(plan, 'Plan'), text(' again')]);

    expect(content).toBe('Compare @Plan again');
    expect(withCarriedPages(mentions, [roadmap, notes, roadmap])).toStrictEqual([
      page(plan, 8, 13),
      page(roadmap),
      page(notes),
    ]);
  });

  it('leave out a page that the text mentions itself', () => {
    const { mentions } = serializeComposerSegments([pagePill(plan, 'Plan'), text(' and '), personPill(annie, 'Annie')]);

    expect(withCarriedPages(mentions, [plan, roadmap])).toStrictEqual([
      page(plan, 0, 5),
      person(annie, 10, 16),
      page(roadmap),
    ]);
  });

  it('leave out a page that the question already carries', () => {
    expect(withCarriedPages([page(plan)], [plan, roadmap])).toStrictEqual([page(plan), page(roadmap)]);
  });

  it('go with a question that mentions nothing itself', () => {
    expect(withCarriedPages([], [plan])).toStrictEqual([page(plan)]);
  });

  it('leave a question as it is when there are none', () => {
    expect(withCarriedPages(questionMentions, [])).toStrictEqual(questionMentions);
    expect(withCarriedPages([], [])).toStrictEqual([]);
  });

  it('change neither list they are made from', () => {
    const own = [page(plan, 0, 5)];
    const carried = [roadmap];

    expect(withCarriedPages(own, carried)).not.toBe(own);
    expect(own).toStrictEqual([page(plan, 0, 5)]);
    expect(carried).toStrictEqual([roadmap]);
  });
});

describe('checking mentions before a question is sent', () => {
  const numbers = (count: number) => Array.from({ length: count }, (_, index) => index + 1);
  const pagePills = (ids: string[]) => ids.map((id, index) => pagePill(id, `Page ${index}`));
  const personPills = (ids: string[]) => ids.map((id, index) => personPill(id, `Person ${index}`));
  /** The question of a message box that holds these pills, with a space after each, as it is sent with `carried`. */
  const send = (pills: ComposerSegment[], carried: string[] = []) => {
    const { content, mentions } = serializeComposerSegments(pills.flatMap((pill) => [pill, text(' ')]));

    return { content, mentions: withCarriedPages(mentions, carried) };
  };
  const check = ({ content, mentions }: { content: string; mentions: ChatMention[] }) =>
    findChatMentionProblem(content, mentions);
  const pages = numbers(MAX_CHAT_MENTION_PAGES).map(pageId);
  const people = numbers(MAX_CHAT_MENTION_PEOPLE).map(personId);

  it('accepts the example of the wire contract', () => {
    expect(findChatMentionProblem(question, questionMentions)).toBeNull();
    expect(findChatMentionProblem('No mentions', [])).toBeNull();
  });

  it('accepts a question at every limit', () => {
    // Every page and every person twice: twenty mentions of five pages and five people.
    const sent = send([...pagePills(pages), ...personPills(people), ...pagePills(pages), ...personPills(people)]);

    expect(sent.mentions).toHaveLength(MAX_CHAT_MENTIONS);
    expect(mentionedPageIds(sent.mentions)).toHaveLength(MAX_CHAT_MENTION_PAGES);
    expect(mentionedPersonIds(sent.mentions)).toHaveLength(MAX_CHAT_MENTION_PEOPLE);
    expect(check(sent)).toBeNull();
  });

  it('refuses more mentions than the server takes, repeated ones included', () => {
    const pills = numbers(MAX_CHAT_MENTIONS + 1).map((n) =>
      n % 2 ? pagePill(plan, 'Plan') : personPill(annie, 'Annie')
    );

    expect(check(send(pills.slice(1)))).toBeNull();
    expect(check(send(pills))).toEqual({ kind: 'too_many_mentions' });
  });

  it('counts carried pages towards the number of mentions', () => {
    const sent = send(pagePills(Array<string>(MAX_CHAT_MENTIONS).fill(plan)), [roadmap]);

    expect(sent.mentions).toHaveLength(MAX_CHAT_MENTIONS + 1);
    expect(check(sent)).toEqual({ kind: 'too_many_mentions' });
  });

  it('refuses more different pages than the server takes, carried ones included', () => {
    const another = pageId(99);

    expect(check(send(pagePills([...pages, ...pages])))).toBeNull();
    expect(check(send(pagePills(pages.slice(1)), [pages[0]]))).toBeNull();
    expect(check(send(pagePills([...pages, another])))).toEqual({ kind: 'too_many_pages' });
    expect(check(send(pagePills(pages), [another]))).toEqual({ kind: 'too_many_pages' });
    expect(check(send([], [...pages, another]))).toEqual({ kind: 'too_many_pages' });
  });

  it('refuses more different people than the server takes', () => {
    expect(check(send(personPills([...people, ...people])))).toBeNull();
    expect(check(send(personPills([...people, personId(99)])))).toEqual({ kind: 'too_many_people' });
  });

  it('refuses a pill without a label', () => {
    const { content, mentions } = serializeComposerSegments([
      text('See '),
      pagePill(plan, 'Plan'),
      pagePill(roadmap, ''),
    ]);

    expect(content).toBe('See @Plan@');
    expect(findChatMentionProblem(content, mentions)).toEqual({ kind: 'label_empty', index: 1 });
  });

  it('refuses a label longer than the server takes', () => {
    const longest = `@${'a'.repeat(MAX_CHAT_MENTION_SPAN_UTF16 - 1)}`;

    expect(findChatMentionProblem(longest, [page(plan, 0, MAX_CHAT_MENTION_SPAN_UTF16)])).toBeNull();
    expect(findChatMentionProblem(`${longest}a`, [page(plan, 0, MAX_CHAT_MENTION_SPAN_UTF16 + 1)])).toEqual({
      kind: 'label_too_long',
      index: 0,
    });
  });

  it.each(['\n', '\r'])('refuses a label that runs over a line break: %j', (lineBreak) => {
    const content = `Hi @Annie${lineBreak}Lee`;

    expect(findChatMentionProblem(content, [person(annie, 3, 13)])).toEqual({ kind: 'label_line_break', index: 0 });
    expect(findChatMentionProblem(content, [person(annie, 3, 9)])).toBeNull();
  });

  it.each<[string, string, ChatMention[], number]>([
    ['a range past the end', '@Plan', [page(plan, 0, 6)], 0],
    ['an empty range', '@Plan', [page(plan, 0, 0)], 0],
    ['a range that does not start at an @', 'See @Plan', [page(roadmap), page(plan, 3, 9)], 1],
    ['ranges out of order', '@A and @B', [page(plan, 7, 9), page(roadmap, 0, 2)], 1],
    ['ranges that overlap', '@Annie Lee', [person(annie, 0, 6), person(eva, 5, 10)], 1],
    ['an end between the two units of an emoji', '@a😀', [page(plan, 0, 3)], 0],
    ['half a range', '@Plan', [{ type: 'page', view_id: plan, end: 5 }], 0],
    ['a person without a range', '@Plan @Annie', [page(plan, 0, 5), person(annie)], 1],
  ])('refuses %s', (_name, content, mentions, index) => {
    expect(findChatMentionProblem(content, mentions)).toEqual({ kind: 'invalid_range', index });
  });
});
