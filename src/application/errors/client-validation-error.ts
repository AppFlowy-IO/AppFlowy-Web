import { t } from 'i18next';

/** Reviewed guidance for client validation, separate from the Cloud-owned catalog. */
export const clientValidationMessages = {
  FORM_DEEP_DUPLICATE_UNAVAILABLE:
    'This page contains a Form and cannot be duplicated yet because its Form settings would not be preserved.',
  FORM_DEEP_DUPLICATE_CHECK_FAILED:
    'Could not check whether this item can be duplicated. Refresh the page and try again.',
  ATOMIC_CREATION_OFFLINE: 'Connect to the internet to create this item.',
  DASHBOARD_VIEW_CREATION_OFFLINE: 'Connect to the internet to create dashboard widget views.',
  ATOMIC_CREATION_SERVER_UPGRADE: 'Update the server to use this creation feature.',
  ATOMIC_CREATION_OWNER_CHANGED: 'The account or workspace changed. Retry in the original workspace.',
  ATOMIC_CREATION_PENDING: 'Creation is pending. Retry the original request to finish.',
  ATOMIC_CREATION_COMMITTED: 'Created, but it could not be opened. Retry to open it.',
  ATOMIC_ROW_CREATED_RELOAD: 'The row was created. Reload this database to open it.',
  ROW_TEMPLATE_CONTENT_UNAVAILABLE:
    'The selected row template content is unavailable. Choose Empty row to create without a template.',
  VERIFICATION_CHANGED: 'The verification changed. Please reopen it.',
} as const;

const translationKeys: Partial<Record<keyof typeof clientValidationMessages, string>> = {
  FORM_DEEP_DUPLICATE_CHECK_FAILED: 'moreAction.duplicateCheckFailed',
  ATOMIC_CREATION_OFFLINE: 'atomicCreation.offline',
  DASHBOARD_VIEW_CREATION_OFFLINE: 'databaseViewCreation.dashboardOnlineRequired',
  ATOMIC_CREATION_SERVER_UPGRADE: 'atomicCreation.serverUpgrade',
  ATOMIC_CREATION_OWNER_CHANGED: 'atomicCreation.ownerChanged',
  ATOMIC_CREATION_PENDING: 'atomicCreation.pending',
  ATOMIC_CREATION_COMMITTED: 'atomicCreation.committed',
  ATOMIC_ROW_CREATED_RELOAD: 'atomicCreation.rowCreatedReload',
  ROW_TEMPLATE_CONTENT_UNAVAILABLE: 'grid.rowTemplate.contentUnavailable',
  VERIFICATION_CHANGED: 'grid.verification.changed',
};

/**
 * Opt reviewed local guidance into the public error renderer. Accept only named
 * client reasons so network diagnostics cannot be passed as public messages.
 */
export class ClientValidationError extends Error {
  readonly sourceDomain = 'client' as const;
  readonly user_error: { schema_version: 1; reason: keyof typeof clientValidationMessages; message: string };

  constructor(reason: keyof typeof clientValidationMessages) {
    const fallback = clientValidationMessages[reason];
    const key = translationKeys[reason];
    const message = key ? t(key, { defaultValue: fallback }) || fallback : fallback;

    super(message);
    this.name = 'ClientValidationError';
    this.user_error = { schema_version: 1, reason, message };
  }
}
