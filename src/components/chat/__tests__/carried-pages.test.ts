import {
  carriedRefusalNotice,
  newestQuestionOf,
  pagesCarriedFrom,
  refusedCarriedPages,
  releasePages,
} from '@/components/chat/lib/carried-pages';
import { readQuestionMentions, withCarriedPages } from '@/components/chat/lib/mentions';
import { type ChatMention, MAX_CHAT_MENTION_PAGES } from '@/components/chat/types/mention';
import { AuthorType, type ChatMessage } from '@/components/chat/types/request';

const pageId = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [plan, roadmap, notes] = [pageId(1), pageId(2), pageId(3)];
const annie = '20000000-0000-4000-8000-000000000001';
const READER = 'reader';

const page = (viewId: string, start?: number, end?: number): ChatMention =>
  start === undefined ? { type: 'page', view_id: viewId } : { type: 'page', view_id: viewId, start, end };

function question(id: number, mentions?: unknown, author = READER): ChatMessage {
  return {
    message_id: id,
    content: '@Q3 Plan what did @Annie Lee commit to?',
    author: { author_type: AuthorType.Human, author_uuid: author, ...(mentions !== undefined && { meta: { mentions } }) },
  };
}

function answer(id: number): ChatMessage {
  return { message_id: id, content: 'An answer', author: { author_type: AuthorType.AI, author_uuid: 'ai' } };
}

/** The messages of a chat as it holds them: newest first, found by id. */
function chat(...messages: ChatMessage[]) {
  const byId = new Map(messages.map((message) => [message.message_id, message]));

  return [messages.map((message) => message.message_id), (id: number) => byId.get(id)] as const;
}

describe("the reader's last question in a chat", () => {
  it('is the newest question they asked, past the answers and the questions of others', () => {
    const mine = question(5);

    expect(
      newestQuestionOf(READER, ...chat(answer(9), question(8, undefined, 'someone-else'), answer(6), mine, question(3)))
    ).toBe(mine);
  });

  it('is the question that is still on its way, once the chat shows it', () => {
    const sending = question(1765500000000);

    expect(newestQuestionOf(READER, ...chat(sending, answer(9), question(8)))).toBe(sending);
  });

  it('is none in a chat where they asked nothing, and for a reader who is not known', () => {
    expect(newestQuestionOf(READER, ...chat(answer(9), question(8, undefined, 'someone-else')))).toBeUndefined();
    expect(newestQuestionOf(READER, ...chat())).toBeUndefined();
    expect(newestQuestionOf(undefined, ...chat(question(8)))).toBeUndefined();
    expect(newestQuestionOf('', ...chat(question(8, undefined, '')))).toBeUndefined();
  });

  it('passes over an id that the chat no longer holds', () => {
    const mine = question(5);
    const [ids, getMessage] = chat(mine);

    expect(newestQuestionOf(READER, [7, ...ids], getMessage)).toBe(mine);
  });
});

describe('the pages that the next question carries', () => {
  const source = (questionId: number, mentions: unknown) => ({
    questionId,
    mentions: readQuestionMentions(question(questionId, mentions)),
  });

  it('are the pages the last question mentioned in its text, each once, in that order', () => {
    const last = source(5, [
      page(roadmap, 0, 8),
      { type: 'person', person_id: annie, start: 18, end: 28 },
      page(plan, 30, 35),
      page(roadmap, 36, 44),
    ]);

    expect(pagesCarriedFrom(last, undefined)).toEqual([roadmap, plan]);
  });

  it('include the pages that the last question carried itself, so they last over many questions', () => {
    expect(pagesCarriedFrom(source(5, [page(plan, 0, 8), page(roadmap), page(notes)]), undefined)).toEqual([
      plan,
      roadmap,
      notes,
    ]);
    expect(pagesCarriedFrom(source(5, [page(roadmap)]), undefined)).toEqual([roadmap]);
  });

  it.each<[string, unknown]>([
    ['mentioned nothing', undefined],
    ['mentioned people only', [{ type: 'person', person_id: annie, start: 18, end: 28 }]],
    ['was stored with mentions this client cannot read', [page(plan, 0, 8), { type: 'date', start: 9, end: 12 }]],
  ])('are none when the last question %s', (_case, mentions) => {
    expect(pagesCarriedFrom(source(5, mentions), undefined)).toEqual([]);
  });

  it('are read the same from the question as it was sent and as the server saved it', () => {
    const sent = [page(plan, 0, 8), page(roadmap)];
    const stored = JSON.parse(JSON.stringify({ user_text: true, mentions: sent })).mentions;

    expect(pagesCarriedFrom(source(1765500000000, sent), undefined)).toEqual([plan, roadmap]);
    expect(pagesCarriedFrom(source(5, stored), undefined)).toEqual([plan, roadmap]);
  });

  it('are never more than one question may mention', () => {
    const ids = Array.from({ length: MAX_CHAT_MENTION_PAGES + 2 }, (_, index) => pageId(index + 1));
    const carried = pagesCarriedFrom(
      source(
        5,
        ids.map((id) => page(id))
      ),
      undefined
    );

    expect(carried).toEqual(ids.slice(0, MAX_CHAT_MENTION_PAGES));
    expect(withCarriedPages([], carried)).toHaveLength(MAX_CHAT_MENTION_PAGES);
  });

  describe('once the reader takes some out', () => {
    const last = source(5, [page(plan, 0, 8), page(roadmap), page(notes)]);

    it('go without those, and keep their order', () => {
      const released = releasePages(undefined, last, [roadmap]);

      expect(released).toEqual({ questionId: 5, positions: new Set([1]) });
      expect(pagesCarriedFrom(last, released)).toEqual([plan, notes]);
    });

    it('go without each page that was taken out of the same question, one after another', () => {
      const released = releasePages(releasePages(releasePages(undefined, last, [roadmap]), last, [plan]), last, [roadmap]);

      expect(released).toEqual({ questionId: 5, positions: new Set([1, 0]) });
      expect(pagesCarriedFrom(last, released)).toEqual([notes]);
    });

    it('are all there again for a newer question, even one that mentions the same page', () => {
      const released = releasePages(undefined, last, [plan]);
      const newer = source(7, [page(plan, 0, 8)]);

      expect(pagesCarriedFrom(newer, released)).toEqual([plan]);
      // And what is taken out of the newer question forgets the older one.
      expect(releasePages(released, newer, [plan])).toEqual({ questionId: 7, positions: new Set([0]) });
    });

    it('keeps a removed tab out when a late outline resolves it to a database', () => {
      const before = source(5, [page(plan, 0, 8), page(plan, 12, 20), page(notes)]);
      const after = source(5, [page(roadmap, 0, 8), page(roadmap, 12, 20), page(notes)]);

      expect(pagesCarriedFrom(after, releasePages(undefined, before, [plan]))).toEqual([notes]);
      expect(pagesCarriedFrom(before, releasePages(undefined, after, [roadmap]))).toEqual([notes]);
    });

    it('leave what was released as it was', () => {
      const released = releasePages(undefined, last, [roadmap]);

      releasePages(released, last, [plan]);
      expect(released).toEqual({ questionId: 5, positions: new Set([1]) });
    });
  });
});

describe('the carried pages that the server refused', () => {
  const carried = [roadmap, notes];
  // A question that mentions one page in its text and carries two.
  const sent = withCarriedPages([page(plan, 0, 8)], carried);

  it('are those it named among the pages without a place in the text', () => {
    expect(sent).toEqual([page(plan, 0, 8), page(roadmap), page(notes)]);
    expect(refusedCarriedPages(carried, sent, [{ index: 2, reason: 'unavailable' }])).toEqual([notes]);
    expect(
      refusedCarriedPages(carried, sent, [
        { index: 1, reason: 'not_shared' },
        { index: 2, reason: 'unavailable' },
      ])
    ).toEqual([roadmap, notes]);
  });

  it('are none when it refused only what the text mentions', () => {
    expect(refusedCarriedPages(carried, sent, [{ index: 0, reason: 'not_shared' }])).toEqual([]);
  });

  it('include a page that the text mentions as well, where it was sent and refused', () => {
    // The roadmap is typed again, so it is sent once, in the text.
    const typedAgain = withCarriedPages([page(roadmap, 0, 8)], carried);

    expect(typedAgain).toEqual([page(roadmap, 0, 8), page(notes)]);
    expect(refusedCarriedPages(carried, typedAgain, [{ index: 0, reason: 'unavailable' }])).toEqual([roadmap]);
  });

  it('are all of them once the chat takes no page mention at all', () => {
    expect(refusedCarriedPages(carried, sent, [{ index: 0, reason: 'unsupported' }])).toEqual([roadmap, notes]);
  });

  it('are none when only a person was refused, or nothing was carried', () => {
    const withPerson: ChatMention[] = [...sent, { type: 'person', person_id: annie, start: 18, end: 28 }];

    expect(refusedCarriedPages(carried, withPerson, [{ index: 3, reason: 'not_member' }])).toEqual([]);
    expect(refusedCarriedPages([], [page(plan, 0, 8)], [{ index: 0, reason: 'unavailable' }])).toEqual([]);
  });
});

describe('what the reader is told of the carried pages that the server refused', () => {
  const carried = [roadmap, notes];

  it('counts them and asks to send the question again, when the message box marks nothing', () => {
    const own = [page(plan, 0, 8)];
    const rejections = [
      { index: 1, reason: 'not_shared' },
      { index: 2, reason: 'unavailable' },
    ] as const;

    expect(withCarriedPages(own, carried)).toEqual([page(plan, 0, 8), page(roadmap), page(notes)]);
    expect(carriedRefusalNotice([roadmap, notes], own, rejections)).toEqual({ kind: 'send_again', count: 2 });
    expect(carriedRefusalNotice([notes], [], [{ index: 1, reason: 'unavailable' }])).toEqual({
      kind: 'send_again',
      count: 1,
    });
  });

  it('is nothing when the message box marks each of them, because the question mentions it too', () => {
    // The roadmap is typed again, so it is sent once, in the text, and its pill says why.
    expect(carriedRefusalNotice([roadmap], [page(roadmap, 0, 8)], [{ index: 0, reason: 'not_shared' }])).toBeNull();
    expect(carriedRefusalNotice([], [page(plan, 0, 8)], [{ index: 0, reason: 'unavailable' }])).toBeNull();
  });

  it('counts only the others, and does not ask to send again, when the message box marks a refusal of its own', () => {
    // This chat takes no page mention: every page of the question is refused, the typed one first.
    const unsupported = [0, 1, 2].map((index) => ({ index, reason: 'unsupported' }) as const);

    expect(carriedRefusalNotice([roadmap, notes], [page(plan, 0, 8)], unsupported)).toEqual({
      kind: 'edit_first',
      count: 2,
    });
    expect(
      carriedRefusalNotice(
        [notes],
        [{ type: 'person', person_id: annie, start: 0, end: 10 }],
        [
          { index: 0, reason: 'not_member' },
          { index: 1, reason: 'unavailable' },
        ]
      )
    ).toEqual({ kind: 'edit_first', count: 1 });
  });
});
