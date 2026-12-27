import { Node } from 'slate';
import * as Y from 'yjs';

import { ERROR_CODE } from '@/application/constants';
import { getCachedProviderDoc } from '@/application/db';
import { getCollab, updateCollab } from '@/application/services/js-services/http/collab-api';
import { uploadFileMultipart } from '@/application/services/js-services/http/file-api';
import { yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import { createEmptyDocument } from '@/application/slate-yjs/utils/yjs';
import { BlockType, ImageType, YDoc } from '@/application/types';
import { consumeCreatedDocument, rememberCreatedDocument } from '@/application/view-loader/created-document';
import { importHtmlFiles } from '@/components/app/import/import-service';
import { parseHTML } from '@/components/editor/parsers/html-parser';
import type { ParsedBlock } from '@/components/editor/parsers/types';

jest.mock('@/application/db', () => ({ getCachedProviderDoc: jest.fn() }));
jest.mock('@/application/services/js-services/http/collab-api', () => ({
  getCollab: jest.fn(),
  updateCollab: jest.fn(),
}));
jest.mock('@/application/services/js-services/http/file-api', () => ({ uploadFileMultipart: jest.fn() }));
jest.mock('@/application/services/js-services/http/import-api', () => ({}));
jest.mock('@/components/editor/parsers/html-parser', () => ({ parseHTML: jest.fn() }));
jest.mock('@/utils/md5', () => ({ calculateMd5: jest.fn() }));
jest.mock('i18next', () => ({ ...jest.requireActual('i18next'), t: (key: string) => key }));

const paragraph: ParsedBlock = {
  type: BlockType.Paragraph,
  data: {},
  text: 'Article 中文 — café.',
  formats: [{ start: 0, end: 7, type: 'bold' }],
  children: [],
};

function htmlFile(name: string) {
  return Object.assign(new File(['<p>Article</p>'], name), { text: jest.fn().mockResolvedValue('<p>Article</p>') });
}

const tooLarge = { code: ERROR_CODE.PAYLOAD_TOO_LARGE, message: 'This request contains too much data.' };

describe('importHtmlFiles', () => {
  const createPage = jest.fn();
  /** The new page as the server keeps it. */
  let page: Y.Doc;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(parseHTML).mockReturnValue([paragraph]);
    createPage.mockResolvedValue({ view_id: 'new-page' });
    page = createEmptyDocument();
    jest.mocked(getCollab).mockImplementation(async () => ({ data: Y.encodeStateAsUpdate(page) }));
    jest.mocked(updateCollab).mockImplementation(async (_workspaceId, _viewId, collab_type, update, context) => {
      if (JSON.stringify({ doc_state: Array.from(update), collab_type }).length > 2 * 1024 * 1024) throw tooLarge;
      Y.applyUpdate(page, update);
      return context;
    });
  });

  afterEach(() => page.destroy());

  const savedContent = () => yDocToSlateContent(page)!;

  it('persists parsed blocks through page creation and a real Yjs update, including embedded images', async () => {
    const image: ParsedBlock = {
      type: BlockType.ImageBlock,
      data: { url: 'data:image/png;base64,AA==', image_type: ImageType.External },
      text: '',
      formats: [],
      children: [],
    };

    jest
      .mocked(parseHTML)
      .mockReturnValue([paragraph, { ...image, data: { ...image.data } }, { ...image, data: { ...image.data } }]);
    jest.mocked(uploadFileMultipart).mockResolvedValue('https://storage.test/image.png');
    const result = await importHtmlFiles({ workspaceId: 'workspace', files: [htmlFile('Article.html')], createPage });

    expect(result).toEqual({ items: [{ fileName: 'Article.html', viewId: 'new-page' }], aborted: false });
    expect(createPage).toHaveBeenCalledWith('Article');
    expect(parseHTML).toHaveBeenCalledWith('<p>Article</p>', expect.objectContaining({ preserveBlockStructure: true }));
    expect(uploadFileMultipart).toHaveBeenCalledTimes(1);
    expect(uploadFileMultipart).toHaveBeenCalledWith({
      workspaceId: 'workspace',
      viewId: 'new-page',
      file: expect.any(File),
    });
    const content = savedContent();

    expect(Node.string(content)).toContain(paragraph.text);
    expect(content.children[0]).toMatchObject({
      children: [{ children: [{ text: 'Article', bold: true }, { text: ' 中文 — café.' }] }],
    });
    expect(content.children.slice(1)).toEqual([
      expect.objectContaining({
        type: BlockType.ImageBlock,
        data: expect.objectContaining({ url: 'https://storage.test/image.png', image_type: ImageType.Internal }),
      }),
      expect.objectContaining({
        type: BlockType.ImageBlock,
        data: expect.objectContaining({ url: 'https://storage.test/image.png', image_type: ImageType.Internal }),
      }),
    ]);
  });

  it('finishes saving an already created page after cancellation and does not start the next file', async () => {
    const controller = new AbortController();

    createPage.mockImplementationOnce(async () => {
      controller.abort();
      return { view_id: 'new-page' };
    });
    const result = await importHtmlFiles({
      workspaceId: 'workspace',
      files: [htmlFile('first.html'), htmlFile('next.html')],
      createPage,
      signal: controller.signal,
    });

    expect(result).toEqual({ items: [{ fileName: 'first.html', viewId: 'new-page' }], aborted: true });
    expect(createPage).toHaveBeenCalledTimes(1);
    expect(Node.string(savedContent())).toContain(paragraph.text);
  });

  it('keeps the whole article when its table is too large to paste', async () => {
    const { parseHTML: parse } = jest.requireActual('@/components/editor/parsers/html-parser');
    const file = htmlFile('Report.html');
    const rows = Array.from({ length: 1001 }, (_, index) => `<tr><td>Row ${index + 1}</td></tr>`).join('');

    jest.mocked(parseHTML).mockImplementation(parse);
    file.text.mockResolvedValue(`<h1>Report</h1><table>${rows}</table><p>The end</p>`);
    const result = await importHtmlFiles({ workspaceId: 'workspace', files: [file], createPage });
    const [title, table, ending] = savedContent().children;

    expect(result.items).toEqual([{ fileName: 'Report.html', viewId: 'new-page' }]);
    expect(Node.string(title)).toBe('Report');
    expect(Node.string(table)).toMatch(/^Row 1Row 2.*Row 1001$/);
    expect(Node.string(ending)).toBe('The end');
  });

  it('opens the new page with its content, not from the local copy that is still empty', async () => {
    const local = createEmptyDocument() as YDoc;
    const owner = { workspaceId: 'workspace', userId: 'user', serverUrl: 'https://test', assertCurrent: jest.fn() };

    jest.mocked(getCachedProviderDoc).mockReturnValue(local);
    rememberCreatedDocument(local, owner, 'new-page');
    await importHtmlFiles({ workspaceId: 'workspace', files: [htmlFile('Article.html')], createPage });

    expect(consumeCreatedDocument(local, 'workspace', 'new-page')).toBe(false);
    local.destroy();
  });

  it('removes the new page when only a part of its content was saved', async () => {
    const save = jest.mocked(updateCollab).getMockImplementation()!;
    const removePage = jest.fn().mockRejectedValue(new Error('Offline'));

    jest.mocked(parseHTML).mockReturnValue([paragraph, paragraph].map((block) => ({ ...block, text: 'a'.repeat(400_000) })));
    jest.mocked(updateCollab).mockImplementationOnce(save).mockRejectedValueOnce(tooLarge);
    const files = [htmlFile('Report.html')];
    const result = await importHtmlFiles({ workspaceId: 'workspace', files, createPage, removePage });

    expect(result.items).toEqual([{ fileName: 'Report.html', code: tooLarge.code, error: expect.any(String) }]);
    expect(removePage).toHaveBeenCalledTimes(1);
    expect(removePage).toHaveBeenCalledWith('new-page');
  });

  it('tells which file has a table that lost its merged cells', async () => {
    jest.mocked(parseHTML).mockImplementation((_html, options) => {
      options?.onTableFlattened?.();
      options?.onTableFlattened?.();
      return [paragraph];
    });
    const result = await importHtmlFiles({ workspaceId: 'workspace', files: [htmlFile('Plan.html')], createPage });

    expect(result.items).toEqual([{
      fileName: 'Plan.html',
      viewId: 'new-page',
      warnings: [{ code: 'html_merged_cells_flattened', count: 2, message: 'editor.table' }],
    }]);
  });

  it('preserves article text when a saved image contains malformed base64', async () => {
    const source = 'data:image/svg+xml;base64,not.valid.base64';

    jest.mocked(parseHTML).mockReturnValue([
      paragraph,
      {
        type: BlockType.ImageBlock,
        data: { url: source, image_type: ImageType.External },
        text: '',
        formats: [],
        children: [],
      },
    ]);
    const result = await importHtmlFiles({ workspaceId: 'workspace', files: [htmlFile('article.html')], createPage });

    expect(result.items[0].viewId).toBe('new-page');
    expect(uploadFileMultipart).not.toHaveBeenCalled();
    expect(Node.string(savedContent())).toContain(paragraph.text);
    expect(savedContent().children[1]).toMatchObject({ data: { url: source, image_type: ImageType.External } });
  });

  it('does not create a page when cancelled while the file is being read', async () => {
    const controller = new AbortController();
    const file = htmlFile('article.html');

    file.text.mockImplementationOnce(async () => {
      controller.abort();
      return '<p>Article</p>';
    });
    const result = await importHtmlFiles({
      workspaceId: 'workspace',
      files: [file],
      createPage,
      signal: controller.signal,
    });

    expect(result).toEqual({ items: [], aborted: true });
    expect(createPage).not.toHaveBeenCalled();
    expect(updateCollab).not.toHaveBeenCalled();
  });
});
