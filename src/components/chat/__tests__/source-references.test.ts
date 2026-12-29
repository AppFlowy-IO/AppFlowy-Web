import { extractChatReferenceIds, isWikiDiscoveryQuestion } from '@/components/chat/lib/source-references';

const workspace = '11111111-1111-4111-8111-111111111111';
const view = '22222222-2222-4222-8222-222222222222';
const tab = '33333333-3333-4333-8333-333333333333';
const origin = 'https://work.example';
const link = `${origin}/app/${workspace}/${view}`;

it('resolves deduplicated page, block, row and database tab links from a message', () => {
  const message = `Read [Notes](${link}) and <${link}?blockId=abc>. Compare ${link}?v=${tab} with ${link}?v=${tab}&r=${view}.`;

  expect(extractChatReferenceIds(message, workspace, origin)).toEqual([view, tab]);
});

it('ignores other deployments, other workspaces, arbitrary identifiers and malformed links', () => {
  const message = [link.replace('work.example', 'work.example:8443'), link.replace(workspace, tab),
    link.replace('work.example', 'user@work.example'), link.replace('/app/', '/published/'),
    `${link}?v=invalid`, `embedded${link}`, tab, 'https://:'].join(' ');

  expect(extractChatReferenceIds(message, workspace, origin)).toEqual([]);
});

it.each(['v', 'r', 'blockId'])('ignores ambiguous duplicate %s parameters', (key) => {
  expect(extractChatReferenceIds(`${link}?${key}=${view}&${key}=${tab}`, workspace, origin)).toEqual([]);
  expect(extractChatReferenceIds(`${link}?${key}=${view}&${key}=${view}`, workspace, origin)).toEqual([]);
});

it('uses the same first twenty unique page references as Cloud for long messages', () => {
  const ids = Array.from({ length: 22 }, (_, index) => `22222222-2222-4222-8222-${String(index).padStart(12, '0')}`);
  const question = [ids[0], ...ids].map((id) => link.replace(view, id)).join(' ');

  expect(extractChatReferenceIds(question, workspace, origin)).toEqual(ids.slice(0, 20));
});

it('recognizes the server-supported compact identifier in a database row permalink', () => {
  expect(extractChatReferenceIds(`${link}?r=${view.replace(/-/g, '')}&v=${tab}`, workspace, origin)).toEqual([tab]);
});

it('uses the wiki query byte limit for both ASCII and multibyte messages', () => {
  expect(isWikiDiscoveryQuestion('a'.repeat(4096))).toBe(true);
  expect(isWikiDiscoveryQuestion('a'.repeat(4097))).toBe(false);
  expect(isWikiDiscoveryQuestion('港'.repeat(1365) + 'a')).toBe(true);
  expect(isWikiDiscoveryQuestion('港'.repeat(1365) + 'ab')).toBe(false);
});
