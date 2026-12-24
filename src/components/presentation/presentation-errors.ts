import i18next from 'i18next';

import type { JobStatus } from './server-contract';

/**
 * What a reader is told when something fails, by meaning. Say what to do next. Never name a
 * provider, its quota or a host: only operators can act on those, and the error keeps its code.
 */
export const PRESENTATION_MESSAGES = {
  // Changed since this page read it.
  sourceChanged: 'The source changed. Refresh it before continuing.',
  presentationChanged: 'This presentation was updated elsewhere. Reload the latest version.',
  itemChanged: 'This item changed elsewhere. Reload it before continuing.',
  templateChanged: 'The template was updated elsewhere. Reload it before saving.',
  preferencesChanged: 'Your presentation preferences changed elsewhere. Reload before saving.',
  settingsUnavailable: 'We couldn’t load your presentation settings. You can continue, but changes to settings won’t be saved.',
  requestReused: 'This request was already used with other settings. Please start again.',
  resultOutdated: 'The source or settings changed. Generate a new result.',

  // The result did not pass a check.
  figureMissing: 'An essential figure was missing from the visible slides. Try more slides or specify which figures to keep.',
  layoutFailed: 'One of the slides would be hard to read. Please try again, or ask for less text per slide in the instructions.',
  exportMismatch: 'PowerPoint did not match the preview. Please try again.',
  exhibitMissing: 'A requested chart or table was missing. Check the source labels and units.',
  reviewInterrupted: 'The slide review was interrupted. Please try again.',
  reviewFailed: 'The slides did not pass the final layout check. Please try again.',
  validationFailed: 'The generated content couldn’t be verified. Please try again.',
  answerUnusable: 'The AI returned an answer that could not be used. Please try again.',
  answerTooLarge: 'The AI’s answer was too large to use. Please try again, or use less content.',

  // Plans and allowances of the workspace.
  slideLimit: 'This workspace has no remaining slide allowance for this request.',
  slidesUsedUp: 'This workspace has used its generated-slide allowance. Saved presentations, preview, and presenting remain available.',
  exportLimit: 'This workspace has used its PowerPoint export allowance.',
  slideCountPlan: 'A paid plan is required for a custom slide count.',
  mapStylePlan: 'A paid plan is required for this mind-map style.',
  companyStylePlan: 'Pro is required to save or edit a company style.',
  companyStyleNeedsPro: 'Saving or editing a company style requires Pro. You can still upload and use ordinary templates within your plan’s upload allowance.',
  planRequired: 'Your plan doesn’t include this. Upgrade the workspace to continue.',
  aiLimit: 'This workspace has reached its AI response allowance.',
  storageLimit: 'This workspace is out of storage. Free up space or upgrade the workspace, then try again.',
  templatePlanLimit: 'This file is larger than your plan allows. Choose a smaller file or upgrade the workspace.',
  askOwner: 'Ask your workspace owner to upgrade to Pro.',

  // Busy or unavailable for now.
  unavailable: 'We couldn’t finish this right now. Please try again in a few minutes.',
  busy: 'Presentation processing is busy. Please try again shortly.',
  queueFull: 'This workspace already has many presentations in progress. Please try again in a few minutes.',
  sourceBusy: 'Source processing is busy. Please try again shortly.',
  allowanceBusy: 'Another operation is using this allowance. Please try again shortly.',
  accountingUnavailable: 'We couldn’t check your AI allowance. Please try again in a few minutes.',
  aiBusy: 'The AI service is busy. Please try again shortly.',
  aiUnavailable: 'The AI service is unavailable right now. Please try again later.',
  aiInterrupted: 'The connection to the AI service was interrupted. Please try again.',
  attemptsExhausted: 'We couldn’t finish this after several attempts. Please try again later.',
  offline: 'We couldn’t connect to AppFlowy. Check your internet connection and try again.',
  controlsUnavailable: 'Some presentation controls are unavailable. Close and reopen to try again.',

  // Sources, files and access.
  signIn: 'Sign in again to continue.',
  pageAccess: 'You no longer have access to this source page.',
  pageLoading: 'The source is still loading. Close this preview and try again.',
  editorNeeded: 'You need editor access to this page to generate or download presentations.',
  editAccessNeeded: 'You need edit access to this page to use AI mind maps or slides. Ask the page owner to give you edit access.',
  guestsExcluded: 'Guests can’t use AI mind maps or slides. Ask a workspace owner to add you as a member.',
  sourceAccess: 'You no longer have permission to read one of the sources.',
  sourceMissing: 'This page or one of its sources is no longer available. Refresh and try again.',
  sourceEmpty: 'This page has no content to present. Add some text or database rows, then try again.',
  sourceUnsupported: 'This page contains content presentations can’t use yet, such as an unsupported database setting.',
  sourceTooLarge: 'The source is too large. Select shorter media, fewer pages or a smaller view.',
  sourceTooLargeForAI: 'The source is too large for the AI model. Select fewer pages, a smaller view or shorter media.',
  imagesUnusable: 'The page has too many images, or some are too large. Remove some or use smaller PNG or JPEG files.',
  generationTooLong: 'The AI took too long to answer. Please try again, or use less content.',
  aiModelUnavailable: 'The AI model for this request is not available right now. Please try again.',
  aiNotLicensed: 'AI features are not available on this server.',
  itemInUse: 'Saved presentations still use this item. Delete them before deleting it.',
  slidesInUse: 'New slides are being made from this version, or it is being downloaded. Please try again in a few minutes.',
  slidesAccess: 'You no longer have permission to delete these slides. Ask a workspace owner to delete them.',
  templateInUse: 'Slides use this template, so this server can’t delete it.',
  templateAccess: 'You don’t have permission to delete this template. Ask a workspace owner to delete it.',
  templateDeleted: 'The selected template was deleted. Choose another one, or let AI choose the design.',
  templateTooLarge: 'This PowerPoint template is too large. Choose a smaller file.',
  templateTooComplex: 'This template is too complex. Choose one with fewer slides and objects.',
  templateInvalid: 'We couldn’t import this template. Choose a valid .pptx or .potx file.',
  templateUploadSlow: 'The upload took too long. Check your internet connection and try again.',
  templateNotSaved: 'We couldn’t save this template. Check its colors, fonts and text, then try again.',
  templateNotReviewed: 'Review and save this template before using it.',
  fileInvalid: 'We couldn’t display this presentation. Try reopening it.',
  deckUnreadable: 'We couldn’t open the latest presentation for this page. You can try again or generate a new one.',
  templatesUnreadable: 'We couldn’t load some of your templates. You can try again or continue without them.',
  madeByNewerVersion: 'This presentation needs a newer version of AppFlowy. You can generate a new one from this page.',

  // Nothing better is known.
  general: 'Something went wrong. Refresh the page and try again.',
  canceled: 'This was canceled before it finished.',
  slidesFailed: 'We couldn’t create the presentation. Please try again.',
  mapFailed: 'We couldn’t create the mind map. Please try again.',
  exportFailed: 'We couldn’t create the PowerPoint file. Please try exporting again.',
} as const;

type Message = keyof typeof PRESENTATION_MESSAGES;

export type FileOperation = 'template' | 'preview' | JobStatus['kind'];

/** Reason codes with wording of their own. Every other code gets a general sentence. */
const REASONS: Readonly<Record<string, Message>> = {
  SOURCE_REVISION_CONFLICT: 'sourceChanged',
  ARTIFACT_VERSION_CONFLICT: 'presentationChanged',
  VERSION_CONFLICT: 'itemChanged',
  OPERATION_CONFLICT: 'itemChanged',
  STYLE_VERSION_CONFLICT: 'templateChanged',
  SESSION_REVISION_CONFLICT: 'preferencesChanged',
  IDEMPOTENCY_CONFLICT: 'requestReused',
  IDEMPOTENCY_KEY_REUSED: 'requestReused',

  SLIDE_EVIDENCE_MISSING: 'figureMissing',
  // Cloud sends this for every layout check, such as size, contrast, overlap and image size.
  SLIDE_LAYOUT_OVERFLOW: 'layoutFailed',
  SLIDE_EXPORT_MISMATCH: 'exportMismatch',
  SLIDE_EXHIBIT_MISSING: 'exhibitMissing',
  SLIDE_CORRECTION_INTERRUPTED: 'reviewInterrupted',
  SLIDE_REVIEW_BLOCKED: 'reviewFailed',
  SLIDE_REVIEW_LIMIT: 'reviewFailed',
  SLIDE_RENDER_FAILED: 'reviewFailed',
  INVALID_VISUAL_REVIEW: 'reviewFailed',
  VALIDATION_FAILED: 'validationFailed',
  INVALID_MODEL_OUTPUT: 'answerUnusable',
  AI_MODEL_INVALID_RESPONSE: 'answerUnusable',
  MODEL_OUTPUT_TOO_LARGE: 'answerTooLarge',
  MODEL_OUTPUT_TRUNCATED: 'answerTooLarge',

  SLIDE_GENERATION_LIMIT: 'slideLimit',
  PPT_EXPORT_LIMIT: 'exportLimit',
  CUSTOM_SLIDE_COUNT: 'slideCountPlan',
  MINDMAP_STYLE: 'mapStylePlan',
  COMPANY_STYLE: 'companyStylePlan',
  PRESENTATION_ENTITLEMENT_REQUIRED: 'planRequired',
  AI_LIMIT: 'aiLimit',
  AI_RESPONSE_LIMIT: 'aiLimit',
  WORKSPACE_STORAGE_LIMIT: 'storageLimit',
  TEMPLATE_FILE_PLAN_LIMIT: 'templatePlanLimit',

  DEPENDENCY_UNAVAILABLE: 'unavailable',
  PERSISTENCE_UNAVAILABLE: 'unavailable',
  PRESENTATION_PROCESSING_FAILED: 'unavailable',
  PRIVATE_OBJECT_UPLOAD_TIMEOUT: 'unavailable',
  PRESENTATION_PROCESSING_BUSY: 'busy',
  TEMPLATE_UPLOAD_BUSY: 'busy',
  PRESENTATION_QUEUE_BUSY: 'queueFull',
  SOURCE_PROCESSING_BUSY: 'sourceBusy',
  AI_ACCOUNTING_BUSY: 'allowanceBusy',
  AI_ACCOUNTING_CONFIGURATION: 'accountingUnavailable',
  AI_ACCOUNTING_INVALID_RESPONSE: 'accountingUnavailable',
  AI_ACCOUNTING_NOT_READY: 'accountingUnavailable',
  AI_ACCOUNTING_UNAVAILABLE: 'accountingUnavailable',
  AI_EXECUTION_BUSY: 'aiBusy',
  // The provider's billing is an operator's concern, so it reads as an outage.
  AI_PROVIDER_QUOTA_EXHAUSTED: 'aiUnavailable',
  AI_EXECUTION_FAILED: 'aiUnavailable',
  AI_EXECUTION_UNAVAILABLE: 'aiUnavailable',
  AI_EXECUTION_RECEIPT_MISMATCH: 'aiUnavailable',
  AI_CLIENT_CONFIGURATION: 'aiUnavailable',
  AI_SETTINGS_UNAVAILABLE: 'aiUnavailable',
  AMBIGUOUS_PRESENTATION_MODEL: 'aiUnavailable',
  INVALID_MODEL_INPUT: 'aiUnavailable',
  AI_EXECUTION_INTERRUPTED: 'aiInterrupted',
  JOB_ATTEMPTS_EXHAUSTED: 'attemptsExhausted',

  AUTHENTICATION_REQUIRED: 'signIn',
  SOURCE_ACCESS_DENIED: 'sourceAccess',
  SOURCE_PERMISSION_DENIED: 'sourceAccess',
  RESOURCE_NOT_FOUND: 'sourceMissing',
  EMPTY_SOURCE: 'sourceEmpty',
  INCOMPLETE_SOURCE: 'sourceUnsupported',
  SOURCE_TOO_LARGE: 'sourceTooLarge',
  SOURCE_STRUCTURE_TOO_LARGE: 'sourceTooLarge',
  MODEL_CONTEXT_EXCEEDED: 'sourceTooLargeForAI',
  TOO_MANY_PRESENTATION_IMAGES: 'imagesUnusable',
  PRESENTATION_IMAGE_SIZE: 'imagesUnusable',
  PRESENTATION_IMAGE_SIZE_OR_IDENTITY: 'imagesUnusable',
  PRESENTATION_IMAGE_SIZE_OR_TYPE: 'imagesUnusable',
  AI_EXECUTION_TIMEOUT: 'generationTooLong',
  AI_MODEL_UNAVAILABLE: 'aiModelUnavailable',
  AI_EXECUTION_NOT_LICENSED: 'aiNotLicensed',
  ARTIFACT_IN_USE: 'itemInUse',
  TEMPLATE_DELETED: 'templateDeleted',
  TEMPLATE_TOO_LARGE: 'templateTooLarge',
  TEMPLATE_SLIDE_LIMIT: 'templateTooComplex',
  TEMPLATE_ELEMENT_LIMIT: 'templateTooComplex',
  INVALID_TEMPLATE_BODY: 'templateInvalid',
  INVALID_TEMPLATE_FILENAME: 'templateInvalid',
  TEMPLATE_UPLOAD_TIMEOUT: 'templateUploadSlow',
  INVALID_STYLE_COLOR: 'templateNotSaved',
  INVALID_STYLE_TEXT: 'templateNotSaved',
  INVALID_TEMPLATE_GEOMETRY: 'templateNotSaved',
  INVALID_TEMPLATE_TEXT: 'templateNotSaved',
  REVIEWED_TEMPLATE_REQUIRED: 'templateNotReviewed',
  STYLE_REVIEW_REQUIRED: 'templateNotReviewed',
  UNSUPPORTED_RENDER_VERSION: 'madeByNewerVersion',
  EXPORT_ARTIFACT_CHANGED: 'exportFailed',
  EXPORT_NOT_READY: 'exportFailed',
  JOB_CANCELED: 'canceled',
};

const JOB_FAILED: Record<JobStatus['kind'], Message> = {
  slides: 'slidesFailed',
  mindmap: 'mapFailed',
  export: 'exportFailed',
};

/** Cloud uses the same reason for a template import, a preview and the file that a job makes. */
const FILE_INVALID: Record<FileOperation, Message> = {
  ...JOB_FAILED,
  template: 'templateInvalid',
  preview: 'fileInvalid',
};

/** In the reader's language. Call it on each failure, after the active workspace language has loaded. */
export function presentationMessage(message: Message): string {
  const defaultValue = PRESENTATION_MESSAGES[message];

  return i18next.t(`presentationErrors.${message}`, { defaultValue }) || defaultValue;
}

/** Wording for a reason code, or undefined for a code that has none. */
export function presentationErrorMessage(reason: string, operation: FileOperation = 'preview'): string | undefined {
  if (reason === 'PRESENTATION_FILE_INVALID') return presentationMessage(FILE_INVALID[operation]);
  return Object.hasOwn(REASONS, reason) ? presentationMessage(REASONS[reason]) : undefined;
}

/** For a job that ended without a result, for a reason without wording. */
export function jobFailedMessage(kind: JobStatus['kind']): string {
  return presentationMessage(JOB_FAILED[kind]);
}
