import type { TFunction } from 'i18next';
import { toast } from 'sonner';

import type { PdfExportJob } from '@/application/services/js-services/http/export-api';
import { waitForPdfExportJob } from '@/application/services/js-services/http/export-api';

import { followPdfExportJob } from '../pdf-export-jobs';

const mockDownloadBlob = jest.fn();

jest.mock('sonner', () => ({
  toast: {
    loading: jest.fn(() => 'progress-toast'),
    dismiss: jest.fn(),
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
  },
}));
jest.mock('@/utils/download', () => ({ downloadBlob: (...args: unknown[]) => mockDownloadBlob(...args) }));
jest.mock('@/application/services/js-services/http/export-api', () => ({
  ...jest.requireActual('@/application/services/js-services/http/export-api'),
  waitForPdfExportJob: jest.fn(),
}));

const mockWait = waitForPdfExportJob as jest.MockedFunction<typeof waitForPdfExportJob>;
const mockToast = toast as jest.Mocked<typeof toast>;
const t = ((key: string) => key) as unknown as TFunction;

function job(jobId = 'job-1'): PdfExportJob {
  return {
    job_id: jobId,
    view_id: 'view-1',
    state: 'queued',
    file_name: 'Grid.pdf',
    content_type: 'application/pdf',
    created_at_ms: 1,
    expires_at_ms: 2,
  };
}

/** The Cancel action of the toast that follows the job. */
function cancelAction(): () => void {
  const options = mockToast.loading.mock.calls[0][1] as { action: { label: string; onClick: () => void } };

  expect(options.action.label).toBe('button.cancel');
  return options.action.onClick;
}

describe('followPdfExportJob', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('says the PDF is being prepared, then downloads it under the panel name when it is ready', async () => {
    mockWait.mockResolvedValue({ blob: new Blob(['%PDF']), filename: 'Grid.pdf' });

    await followPdfExportJob({ workspaceId: 'ws', job: job(), fileName: () => 'Project tracker.pdf', t });

    expect(mockToast.loading).toHaveBeenCalledWith('shareAction.exportPdfInBackground', expect.any(Object));
    // Cancel must be clickable while the modal Share popover the export came from is still open.
    expect(mockToast.loading.mock.calls[0][1]).toMatchObject({ style: { pointerEvents: 'auto' } });
    expect(mockWait).toHaveBeenCalledWith('ws', job(), { signal: expect.any(AbortSignal) });
    expect(mockToast.dismiss).toHaveBeenCalledWith('progress-toast');
    expect(mockDownloadBlob).toHaveBeenCalledWith(expect.any(Blob), 'Project tracker.pdf');
    expect(mockToast.success).toHaveBeenCalledWith('shareAction.exportPdfSuccess');
  });

  it('gives the export up from the toast, without downloading anything', async () => {
    mockWait.mockImplementation(
      (_workspaceId, _job, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        })
    );

    const following = followPdfExportJob({ workspaceId: 'ws', job: job(), fileName: (name) => name, t });

    cancelAction()();
    await following;

    expect(mockToast.info).toHaveBeenCalledWith('shareAction.exportPdfCancelled');
    expect(mockToast.error).not.toHaveBeenCalled();
    expect(mockDownloadBlob).not.toHaveBeenCalled();
  });

  it.each([
    ['too_large', 'shareAction.exportPdfTooLarge'],
    ['stalled', 'shareAction.exportPdfTryAgain'],
    ['parts_unavailable', 'shareAction.exportPdfTryAgain'],
    ['render_failed', 'shareAction.exportPdfError'],
    ['a reason this client does not know', 'shareAction.exportPdfError'],
  ])('tells why a job ended without a file (%s)', async (failure, message) => {
    mockWait.mockRejectedValue({ code: -1, message: 'ended', pdfExportFailure: failure });

    await followPdfExportJob({ workspaceId: 'ws', job: job(), fileName: (name) => name, t });

    expect(mockToast.error).toHaveBeenCalledWith(message);
    expect(mockDownloadBlob).not.toHaveBeenCalled();
  });

  it('follows a job once while the same export is asked for again', async () => {
    let finish!: () => void;

    mockWait.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ blob: new Blob(['%PDF']), filename: 'Grid.pdf' });
        })
    );

    const first = followPdfExportJob({ workspaceId: 'ws', job: job(), fileName: (name) => name, t });

    await followPdfExportJob({ workspaceId: 'ws', job: job(), fileName: (name) => name, t });
    expect(mockToast.info).toHaveBeenCalledWith('shareAction.exportPdfAlreadyPreparing');

    finish();
    await first;
    expect(mockWait).toHaveBeenCalledTimes(1);
    expect(mockDownloadBlob).toHaveBeenCalledTimes(1);

    // Once it has ended, asking again follows the new answer.
    mockWait.mockResolvedValue({ blob: new Blob(['%PDF']), filename: 'Grid.pdf' });
    await followPdfExportJob({ workspaceId: 'ws', job: job(), fileName: (name) => name, t });
    expect(mockWait).toHaveBeenCalledTimes(2);
  });
});
