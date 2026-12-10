import { readErrorIdentity } from '@/application/errors/error-message';

/**
 * A dashboard was not copied, because the view of one of its widgets could not be. It reads
 * like the error that stopped the copy (its code, diagnostic and public wording), so callers
 * treat it the same way, and says which widget it was.
 */
export class DashboardWidgetCopyError extends Error {
  readonly widgetName: string;

  constructor(widgetName: string, error: unknown) {
    const message = (error as { message?: unknown } | null | undefined)?.message;

    super(typeof message === 'string' ? message : undefined, { cause: error });
    Object.assign(this, readErrorIdentity(error));
    this.name = 'DashboardWidgetCopyError';
    this.widgetName = widgetName;
  }
}
