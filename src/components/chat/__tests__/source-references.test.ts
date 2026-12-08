import { extractChatReferenceIds } from '@/components/chat/lib/source-references';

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
    `${link}?v=invalid`, tab, 'https://:'].join(' ');

  expect(extractChatReferenceIds(message, workspace, origin)).toEqual([]);
});
