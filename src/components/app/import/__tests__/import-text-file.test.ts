import { Node } from 'slate';
import * as Y from 'yjs';

import { getCollab, updateCollab } from '@/application/services/js-services/http/collab-api';
import { yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import { createEmptyDocument } from '@/application/slate-yjs/utils/yjs';
import { BlockType } from '@/application/types';

import { populateDocumentWithTextFile } from '../import-service';

jest.mock('@/application/services/js-services/http/collab-api', () => ({
  getCollab: jest.fn(),
  updateCollab: jest.fn(),
}));
jest.mock('@/application/services/js-services/http/import-api', () => ({}));

async function importText(name: string, type: string, text: string) {
  const file = Object.assign(new File([text], name, { type }), { text: async () => text });
  const empty = createEmptyDocument();

  jest.mocked(getCollab).mockResolvedValue({ data: Y.encodeStateAsUpdate(empty) });
  empty.destroy();
  await populateDocumentWithTextFile('workspace', 'new-page', file);
}

function reopen() {
  const doc = new Y.Doc();

  expect(updateCollab).toHaveBeenCalledTimes(1);
  Y.applyUpdate(doc, jest.mocked(updateCollab).mock.calls[0][3]);
  const content = yDocToSlateContent(doc)!;

  doc.destroy();
  return content.children;
}

describe('text and Markdown imports', () => {
  beforeEach(() => jest.clearAllMocks());

  it.each([
    ['shipping.txt', 'text/plain', '\n'],
    ['shipping.TXT', '', '\r\n'],
    ['shipping', 'text/plain', '\r'],
  ])('keeps literal text and blank lines in %s after reopening', async (name, type, newline) => {
    const lines = [
      '',
      '# Shipping log',
      '',
      '  Status **public**  ',
      'Pallet <small> with 2 & 3.',
      '',
      '',
      '[Cargo](shipping) — 東京',
      '',
    ];

    await importText(name, type, lines.join(newline));
    const blocks = reopen();

    expect(blocks.map(Node.string)).toEqual(lines);
    expect(blocks).toMatchObject(
      lines.map((text) => ({ type: BlockType.Paragraph, children: [{ children: [{ text }] }] }))
    );
  });

  it.each(['shipping.md', 'shipping.Markdown'])('keeps Markdown formatting in %s even with a plain MIME type', async (name) => {
    await importText(name, 'text/plain', '# Shipping log\n\nStatus **public**');
    const blocks = reopen();

    expect(blocks.map(Node.string)).toEqual(['Shipping log', 'Status public']);
    expect(blocks[0].type).toBe(BlockType.HeadingBlock);
    expect(blocks[1]).toMatchObject({
      children: [{ children: [{ text: 'Status ' }, { text: 'public', bold: true }] }],
    });
  });

  it('leaves a newly created page alone for an empty file', async () => {
    await importText('empty.txt', 'text/plain', '');
    expect(updateCollab).not.toHaveBeenCalled();
  });
});
