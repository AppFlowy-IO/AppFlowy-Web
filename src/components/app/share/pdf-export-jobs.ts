import type { TFunction } from 'i18next';
import { toast } from 'sonner';

import {
  isAbortError,
  isPdfExportJobError,
  PdfExportJob,
  waitForPdfExportJob,
} from '@/application/services/js-services/http/export-api';
import { downloadBlob } from '@/utils/download';

/**
 * The jobs this page follows. The server makes the same export, asked for again
 * while its job renders, into that same job; following it twice would download
 * its file twice.
 */
const followedJobs = new Set<string>();

export interface FollowPdfExportJobOptions {
  workspaceId: string;
  job: PdfExportJob;
  /** The name the file is saved under, from the name the server gives it. */
  fileName: (serverFileName: string) => string;
  t: TFunction;
}

/**
 * Follows a PDF export that a Worker renders, without holding the page: a toast
 * says the PDF is being prepared and offers to cancel it, and the file downloads
 * once it is ready. Resolves when the export has ended, whichever way.
 */
export async function followPdfExportJob({ workspaceId, job, fileName, t }: FollowPdfExportJobOptions): Promise<void> {
  if (followedJobs.has(job.job_id)) {
    toast.info(t('shareAction.exportPdfAlreadyPreparing'));
    return;
  }

  followedJobs.add(job.job_id);
  const controller = new AbortController();
  const progressToast = toast.loading(t('shareAction.exportPdfInBackground'), {
    duration: Infinity,
    action: { label: t('button.cancel'), onClick: () => controller.abort() },
    // The Share popover the export started from may still be open. As a modal layer it turns
    // pointer events off for the rest of the page, so without this the first click on Cancel
    // would only close the popover.
    style: { pointerEvents: 'auto' },
  });

  try {
    const { blob, filename } = await waitForPdfExportJob(workspaceId, job, { signal: controller.signal });

    toast.dismiss(progressToast);
    downloadBlob(blob, fileName(filename));
    toast.success(t('shareAction.exportPdfSuccess'));
  } catch (error) {
    toast.dismiss(progressToast);
    if (controller.signal.aborted || isAbortError(error)) {
      toast.info(t('shareAction.exportPdfCancelled'));
    } else {
      toast.error(pdfExportErrorMessage(error, t));
    }
  } finally {
    followedJobs.delete(job.job_id);
  }
}

/** What to tell the user about an export that ended without a file. */
export function pdfExportErrorMessage(error: unknown, t: TFunction): string {
  if (isPdfExportJobError(error)) {
    switch (error.pdfExportFailure) {
      case 'too_large':
        return t('shareAction.exportPdfTooLarge');
      case 'parts_unavailable':
      case 'stalled':
        return t('shareAction.exportPdfTryAgain');
      case 'cancelled':
        return t('shareAction.exportPdfCancelled');
      default:
        return t('shareAction.exportPdfError');
    }
  }

  return (error as { message?: string } | undefined)?.message || t('shareAction.exportPdfError');
}
