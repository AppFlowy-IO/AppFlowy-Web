import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';

import { ViewLayout } from '@/application/types';
import {
  importCsvFilesAsDatabases,
  importDocumentFiles,
  importHtmlFiles,
  populateDocumentWithTextFile,
} from '@/components/app/import/import-service';
import ImportDialog from '@/components/app/import/ImportDialog';
import { getConfigValue } from '@/utils/runtime-config';
import { updateServerInfo } from '@/utils/server-info';

const toView = jest.fn();
const addPage = jest.fn();
const deletePage = jest.fn();

jest.mock('@/components/app/app.hooks', () => ({
  useAppOperations: () => ({ addPage, deletePage }),
  useCurrentWorkspaceId: () => 'workspace-1',
  useOpenPageModal: () => jest.fn(),
  useToView: () => toView,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options && ('name' in options || 'count' in options) ? `${key}:${JSON.stringify(options)}` : key,
  }),
}));

jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() } }));

jest.mock('@/components/app/import/import-service', () => ({
  ImportAbortError: class ImportAbortError extends Error {},
  importConfluenceZipToView: jest.fn(),
  importNotionZipToView: jest.fn(),
  importCsvFilesAsDatabases: jest.fn(),
  importDocumentFiles: jest.fn(),
  importHtmlFiles: jest.fn(),
  populateDocumentWithTextFile: jest.fn(),
  stripFileExtension: (name: string) => name,
}));

const importDocs = importDocumentFiles as jest.MockedFunction<typeof importDocumentFiles>;
const importHtml = jest.mocked(importHtmlFiles);

function renderDialog() {
  const onOpenChange = jest.fn();
  const result = render(<ImportDialog open parentViewId='parent-1' onOpenChange={onOpenChange} />);

  return { ...result, onOpenChange };
}

function pick(testId: string, files: File[]) {
  fireEvent.change(screen.getByTestId(testId), { target: { files } });
}

describe('ImportDialog document file tiles', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    importDocs.mockReset();
    importHtml.mockReset();
    updateServerInfo(getConfigValue('APPFLOWY_BASE_URL', 'https://test.appflowy.cloud'), {
      status: 'available', info: { enable_page_history: true, self_hosted: false },
    });
  });

  it.each([
    ['html', '.html,.htm,text/html'],
    ['docx', '.doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['pdf', '.pdf,application/pdf'],
  ])('the %s tile opens a multi-file picker restricted to its format', (format, accept) => {
    renderDialog();

    const input = screen.getByTestId(`import-${format}-input`);
    const click = jest.spyOn(input, 'click');

    fireEvent.click(screen.getByTestId(`import-${format}`));

    expect(click).toHaveBeenCalledTimes(1);
    expect(input.accept).toBe(accept);
    expect(input.multiple).toBe(true);
    click.mockRestore();
  });

  it('imports the picked files sequentially under the current parent and opens the first page', async () => {
    importDocs.mockResolvedValue({
      items: [
        { fileName: 'a.docx', viewId: 'view-a' },
        { fileName: 'b.docx', viewId: 'view-b' },
      ],
      aborted: false,
    });
    const { onOpenChange } = renderDialog();
    const files = [new File(['a'], 'a.docx'), new File(['b'], 'b.docx')];

    pick('import-docx-input', files);

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(importDocs).toHaveBeenCalledWith({
      workspaceId: 'workspace-1',
      parentViewId: 'parent-1',
      files,
      format: 'docx',
      signal: expect.any(AbortSignal),
      onFileStart: expect.any(Function),
    });
    expect(importCsvFilesAsDatabases).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith('importPanel.successCount:{"count":2}');
    expect(toast.error).not.toHaveBeenCalled();
    expect(toView).toHaveBeenCalledWith('view-a');
  });

  it('imports HTML through browser parsing and ordinary page creation', async () => {
    importHtml.mockResolvedValue({ items: [{ fileName: 'article.html', viewId: 'html-view' }], aborted: false });
    addPage.mockResolvedValue({ view_id: 'html-view' });
    const { onOpenChange } = renderDialog();
    const files = [new File(['<p>Article</p>'], 'article.html')];

    pick('import-html-input', files);

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(importDocs).not.toHaveBeenCalled();
    expect(importHtml).toHaveBeenCalledWith({
      workspaceId: 'workspace-1',
      files,
      signal: expect.any(AbortSignal),
      onFileStart: expect.any(Function),
      createPage: expect.any(Function),
      removePage: deletePage,
    });
    await importHtml.mock.calls[0][0].createPage('article');
    expect(addPage).toHaveBeenCalledWith('parent-1', expect.objectContaining({ name: 'article', layout: ViewLayout.Document }));
    expect(toView).toHaveBeenCalledWith('html-view');
  });

  it('removes the new page and says why when a Markdown file cannot be saved', async () => {
    addPage.mockResolvedValue({ view_id: 'markdown-view' });
    deletePage.mockRejectedValue(new Error('Offline'));
    jest.mocked(populateDocumentWithTextFile).mockRejectedValue(new Error('Connection lost'));
    renderDialog();

    pick('import-markdown-input', [new File(['# Notes'], 'notes.md')]);

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Connection lost'));
    expect(deletePage).toHaveBeenCalledTimes(1);
    expect(deletePage).toHaveBeenCalledWith('markdown-view');
  });

  it('shows every converter warning for a Word document in one notification', async () => {
    const warnings = [
      { code: 'tracked_deletions', count: 1, message: 'Tracked deletions were omitted.' },
      { code: 'text_box', count: 1, message: 'Text boxes were omitted.' },
      { code: 'comments', count: 1, message: 'Comments were omitted.' },
    ];

    importDocs.mockResolvedValue({ items: [{ fileName: 'offer.docx', viewId: 'view-a', warnings }], aborted: false });
    const { onOpenChange } = renderDialog();

    pick('import-docx-input', [new File(['a'], 'offer.docx')]);

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(toast.warning).toHaveBeenCalledTimes(1);
    const message = jest.mocked(toast.warning).mock.calls[0][0];

    expect(message).toContain('offer.docx');
    for (const warning of warnings) expect(message).toContain(warning.message);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toView).toHaveBeenCalledWith('view-a');
  });

  it('keeps warnings from multiple imported files together with the total', async () => {
    const items = ['First & Last.docx', 'Second.docx'].map((fileName, index) => ({
      fileName,
      viewId: `view-${index}`,
      warnings: [{ code: 'comments', count: 1, message: `Comment ${index} was omitted.` }],
    }));

    importDocs.mockResolvedValue({ items, aborted: false });
    const { onOpenChange } = renderDialog();

    pick('import-docx-input', items.map(({ fileName }) => new File(['a'], fileName)));

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(toast.warning).toHaveBeenCalledTimes(1);
    const message = jest.mocked(toast.warning).mock.calls[0][0];

    expect(message).toContain('importPanel.successCount:{"count":2}');
    expect(message).toContain('"name":"First & Last.docx","summary":"Comment 0 was omitted."');
    expect(message).toContain('"name":"Second.docx","summary":"Comment 1 was omitted."');
    expect(toView).toHaveBeenCalledWith('view-0');
  });

  it.each([true, false])('keeps a partial PDF result in one notification (warnings: %s)', async (withWarnings) => {
    const warning = { code: 'pdf_images_not_imported', count: 1, message: 'Images were not imported.' };

    importDocs.mockResolvedValue({
      items: [
        { fileName: 'scan.pdf', error: 'Run OCR before importing' },
        { fileName: 'itinerary.pdf', viewId: 'view-i', warnings: withWarnings ? [warning] : [] },
      ],
      aborted: false,
    });
    const { onOpenChange } = renderDialog();

    pick('import-pdf-input', [new File(['s'], 'scan.pdf'), new File(['i'], 'itinerary.pdf')]);

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(toast.error).toHaveBeenCalledTimes(1);
    const message = jest.mocked(toast.error).mock.calls[0][0];

    expect(message).toContain('importPanel.partialSuccess:{"success":1,"count":2}');
    expect(message).toContain('scan.pdf');
    expect(message).toContain('Run OCR before importing');
    if (withWarnings) {
      expect(message).toContain('itinerary.pdf');
      expect(message).toContain(warning.message);
    }

    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
    expect(toView).toHaveBeenCalledWith('view-i');
  });

  it('reports converter warnings and failed files, and stays open when files remain', async () => {
    importDocs.mockResolvedValue({
      items: [
        {
          fileName: 'scan.pdf',
          error: 'this PDF has no selectable text; run OCR on it before importing',
        },
        {
          fileName: 'report.pdf',
          viewId: 'view-r',
          warnings: [{ code: 'pdf_images_not_imported', count: 1, message: 'Images were not imported' }],
        },
      ],
      aborted: true,
    });
    const { onOpenChange } = renderDialog();

    pick('import-pdf-input', [new File(['s'], 'scan.pdf'), new File(['r'], 'report.pdf'), new File(['t'], 'third.pdf')]);

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    const message = jest.mocked(toast.error).mock.calls[0][0];

    expect(message).toContain('importPanel.successCount:{"count":1}');
    expect(message).not.toContain('partialSuccess');
    expect(message).toContain(
      'importPanel.failedFile:{"name":"scan.pdf","reason":"this PDF has no selectable text; run OCR on it before importing"'
    );
    expect(message).toContain(
      'importPanel.importedWithWarnings:{"name":"report.pdf","summary":"Images were not imported"'
    );
    // Cancelled mid-batch: the dialog stays open so the third file can be retried.
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(toView).not.toHaveBeenCalled();
  });

  it.each([
    ['pdf', 30],
    ['docx', 60],
  ] as const)('sends all %s files for server size validation', async (format, sizeMiB) => {
    const small = new File(['s'], `small.${format}`);
    const big = new File(['b'], `big.${format}`);

    Object.defineProperty(big, 'size', { value: sizeMiB * 1024 * 1024 });
    importDocs.mockResolvedValue({
      items: [
        { fileName: big.name, viewId: 'view-b' },
        { fileName: small.name, viewId: 'view-s' },
      ],
      aborted: false,
    });
    const { onOpenChange } = renderDialog();

    pick(`import-${format}-input`, [big, small]);

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(importDocs.mock.calls[0][0].files).toEqual([big, small]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('does not navigate when a successful batch result arrives after the dialog is cancelled', async () => {
    let resolveBatch!: (result: Awaited<ReturnType<typeof importDocumentFiles>>) => void;

    importDocs.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveBatch = resolve;
        })
    );
    const { onOpenChange } = renderDialog();

    pick('import-pdf-input', [new File(['x'], 'report.pdf')]);
    await waitFor(() => expect(importDocs).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('import-dialog-close'));

    expect(importDocs.mock.calls[0][0].signal?.aborted).toBe(true);
    await act(async () => {
      resolveBatch({ items: [{ fileName: 'report.pdf', viewId: 'view-r' }], aborted: false });
    });

    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(toView).not.toHaveBeenCalled();
  });

  it.each([1028, 1015])(
    'shows a storage prompt for quota code %s even alongside an earlier conversion failure',
    async (code) => {
      importDocs.mockResolvedValue({
        items: [
          { fileName: 'broken.pdf', error: 'Run OCR before importing' },
          { fileName: 'report.pdf', error: 'Server quota message', code },
        ],
        aborted: false,
      });
      const { onOpenChange } = renderDialog();

      pick('import-pdf-input', [
        new File(['x'], 'broken.pdf'),
        new File(['x'], 'report.pdf'),
        new File(['x'], 'next.pdf'),
      ]);

      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
      const message = jest.mocked(toast.error).mock.calls[0][0];

      expect(message).toContain('importPanel.storageLimitExceeded');
      expect(message).toContain('Run OCR before importing');
      expect(onOpenChange).not.toHaveBeenCalledWith(false);
      expect(toView).not.toHaveBeenCalled();
    }
  );

  it('shows administrator guidance for self-hosted storage errors without offering a Pro upgrade', async () => {
    updateServerInfo(getConfigValue('APPFLOWY_BASE_URL', 'https://test.appflowy.cloud'), {
      status: 'available', info: { enable_page_history: true, self_hosted: true },
    });
    importDocs.mockResolvedValue({
      items: [{ fileName: 'report.pdf', error: 'Disk is full', code: 1028 }],
      aborted: false,
    });
    renderDialog();

    pick('import-pdf-input', [new File(['x'], 'report.pdf')]);

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('importPanel.storageLimitAdministrator'));
    expect(toast.error).not.toHaveBeenCalledWith('importPanel.storageLimitExceeded');
    expect(toView).not.toHaveBeenCalled();
  });

  it('keeps the dialog open when the last file hits the storage limit after a successful import', async () => {
    importDocs.mockResolvedValue({
      items: [
        { fileName: 'first.docx', viewId: 'view-first' },
        { fileName: 'second.docx', error: 'Quota', code: 1028 },
      ],
      aborted: false,
    });
    const { onOpenChange } = renderDialog();

    pick('import-docx-input', [new File(['x'], 'first.docx'), new File(['x'], 'second.docx')]);

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    const message = jest.mocked(toast.error).mock.calls[0][0];

    expect(message).toContain('importPanel.storageLimitExceeded');
    expect(message).toContain('importPanel.partialSuccess:{"success":1,"count":2}');
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(toView).not.toHaveBeenCalled();
  });

  it.each([1017, 1037])('does not mislabel error code %s as exhausted workspace storage', async (code) => {
    importDocs.mockResolvedValue({
      items: [{ fileName: 'report.pdf', error: 'Specific server error', code }],
      aborted: false,
    });
    renderDialog();

    pick('import-pdf-input', [new File(['x'], 'report.pdf')]);

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Specific server error'));
    expect(toast.error).not.toHaveBeenCalledWith('importPanel.storageLimitExceeded');
  });

  it('shows the batch counter and lets the close button cancel the batch', async () => {
    let resolveBatch: (value: { items: []; aborted: boolean }) => void = () => undefined;

    importHtml.mockImplementation(
      ({ onFileStart, signal }) =>
        new Promise((resolve) => {
          onFileStart?.(1, 3);
          signal?.addEventListener('abort', () => resolve({ items: [], aborted: true }));
          resolveBatch = resolve;
        })
    );
    const { onOpenChange } = renderDialog();

    pick('import-html-input', [new File(['1'], '1.html'), new File(['2'], '2.html'), new File(['3'], '3.html')]);

    await waitFor(() => expect(screen.queryByTestId('import-html-progress')).not.toBeNull());
    expect(screen.getByTestId('import-html-progress').textContent).toContain('importPanel.importingCount');
    expect(screen.getByTestId('import-pdf').disabled).toBe(true);

    const close = screen.getByTestId('import-dialog-close');

    expect(close.disabled).toBe(false);
    fireEvent.click(close);

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(importHtml.mock.calls[0][0].signal?.aborted).toBe(true);
    resolveBatch({ items: [], aborted: true });
  });
});
