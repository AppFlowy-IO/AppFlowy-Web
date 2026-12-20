import isURL from 'validator/lib/isURL';

import { getConfigValue } from '@/utils/runtime-config';
import { usesWebSession } from '@/utils/web-session';

const UUID_PATH_SEGMENT = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PUBLIC_FORM_UPLOAD_PATH = new RegExp(
  `^/api/workspace/public-form/${UUID_PATH_SEGMENT}/uploads/${UUID_PATH_SEGMENT}$`,
  'i'
);

/**
 * Constructs file storage URLs for the AppFlowy API
 * Centralizes URL construction logic to reduce code duplication
 */

/**
 * Gets the base URL for file storage API
 */
function getFileStorageBaseUrl(): string {
  return getConfigValue('APPFLOWY_BASE_URL', '') + '/api/file_storage';
}

// Shared document data must keep the canonical Cloud URL so it also works
// for native clients. Only the actual Web fetch uses the session route.
function sessionCloudBase(): URL | undefined {
  const configured = usesWebSession() && window.__APP_CONFIG__?.APPFLOWY_BASE_URL;

  if (!configured) return;
  try {
    const url = new URL(configured, window.location.origin);

    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) return url;
  } catch {
    return;
  }
}

export function isFileURL(url: string): boolean {
  if (isAppFlowyAuthenticatedFileUrl(url)) {
    return true;
  }

  // validator/lib/isURL may fail for localhost if strict options are used,
  // or simply return false for some valid internal URLs.
  // We specifically allow localhost URLs.
  if (url.startsWith('http://localhost') || url.startsWith('https://localhost')) {
    return true;
  }

  return isURL(url);
}

interface AuthenticatedFileRoute {
  url: string;
  kind: 'storage' | 'form-upload';
}

/** Parse once against the API origin; callers send credentials only to the returned URL. */
export function resolveAuthenticatedFileRoute(value: string): AuthenticatedFileRoute | undefined {
  if (!value || !/^(?:https?:\/\/|\/(?![/\\]))/i.test(value)) return;
  const configured = getConfigValue('APPFLOWY_BASE_URL', '').trim();

  try {
    const base = new URL(configured || window.location.origin);
    const prefix = base.pathname.replace(/\/$/, '');
    let url = new URL(value, base.origin);

    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return;
    if (usesWebSession()) {
      const cloud = sessionCloudBase();
      const source = cloud?.pathname.replace(/\/+$/, '') ?? '';
      const sameWeb = url.origin === base.origin;
      const path = (sameWeb || url.origin === cloud?.origin) && url.pathname.startsWith(source + '/')
        ? url.pathname.slice(source.length)
        : sameWeb ? url.pathname : '';

      if (path.startsWith('/api/file_storage/') || PUBLIC_FORM_UPLOAD_PATH.test(path)) {
        url = new URL(prefix + path + url.search + url.hash, base.origin);
      }
    }

    if (url.origin !== base.origin) return;

    const storage = `${prefix}/api/file_storage`;

    if (url.pathname === storage || url.pathname.startsWith(`${storage}/`)) return { url: url.href, kind: 'storage' };
    if (!url.search && !url.hash && url.pathname.startsWith(prefix) && PUBLIC_FORM_UPLOAD_PATH.test(url.pathname.slice(prefix.length))) {
      return { url: url.href, kind: 'form-upload' };
    }
  } catch {
    // An invalid URL or configuration cannot receive credentials.
  }
}

export function isAppFlowyFileStorageUrl(url: string): boolean {
  return resolveAuthenticatedFileRoute(url)?.kind === 'storage';
}

export function isAppFlowyPublicFormUploadUrl(url: string): boolean {
  return resolveAuthenticatedFileRoute(url)?.kind === 'form-upload';
}

export function isAppFlowyAuthenticatedFileUrl(url: string): boolean {
  return resolveAuthenticatedFileRoute(url) !== undefined;
}

/** The file storage URL of a blob in its private or public namespace. */
export function getAppFlowyBlobUrl(workspaceId: string, parentDir: string, fileId: string, isPublic = false): string {
  return `${getFileStorageBaseUrl()}/${workspaceId}/${isPublic ? 'public/' : ''}v1/blob/${parentDir}/${fileId}`;
}

/**
 * Constructs URL for file retrieval
 * @param workspaceId - The workspace ID
 * @param viewId - The view ID (parent directory)
 * @param fileId - The file ID
 * @returns Complete file URL
 */
export function getAppFlowyFileUrl(workspaceId: string, viewId: string, fileId: string): string {
  const cloud = sessionCloudBase();
  const base = cloud ? cloud.href.replace(/\/+$/, '') + '/api/file_storage' : getFileStorageBaseUrl();

  return `${base}/${workspaceId}/v1/blob/${viewId}/${fileId}`;
}

/**
 * Constructs URL for file upload endpoint
 * @param workspaceId - The workspace ID
 * @param viewId - The view ID (used as parent_dir)
 * @returns Complete upload URL
 */
export function getAppFlowyFileUploadUrl(workspaceId: string, viewId: string): string {
  return `${getFileStorageBaseUrl()}/${workspaceId}/v1/blob/${viewId}`;
}

/**
 * Constructs URL for creating a multipart upload session
 * @param workspaceId - The workspace ID
 * @returns Complete create upload URL
 */
export function getMultipartCreateUrl(workspaceId: string): string {
  return `${getFileStorageBaseUrl()}/${workspaceId}/create_upload`;
}

/**
 * Constructs URL for uploading a part in a multipart upload
 * @param workspaceId - The workspace ID
 * @param parentDir - The parent directory (view ID)
 * @param fileId - The file ID
 * @param uploadId - The upload session ID
 * @param partNumber - The part number (1-indexed)
 * @returns Complete upload part URL
 */
export function getMultipartUploadPartUrl(
  workspaceId: string,
  parentDir: string,
  fileId: string,
  uploadId: string,
  partNumber: number
): string {
  return `${getFileStorageBaseUrl()}/${workspaceId}/upload_part/${parentDir}/${fileId}/${uploadId}/${partNumber}`;
}

/**
 * Constructs URL for listing uploaded parts in a multipart upload
 */
export function getMultipartUploadedPartsUrl(
  workspaceId: string,
  parentDir: string,
  fileId: string,
  uploadId: string
): string {
  return `${getFileStorageBaseUrl()}/${workspaceId}/upload_parts/${parentDir}/${fileId}/${uploadId}`;
}

/**
 * Constructs URL for aborting a multipart upload
 */
export function getMultipartAbortUrl(workspaceId: string, parentDir: string, fileId: string, uploadId: string): string {
  return `${getFileStorageBaseUrl()}/${workspaceId}/upload/${parentDir}/${fileId}/${uploadId}`;
}

/**
 * Constructs URL for completing a multipart upload
 * @param workspaceId - The workspace ID
 * @returns Complete upload completion URL
 */
export function getMultipartCompleteUrl(workspaceId: string): string {
  return `${getFileStorageBaseUrl()}/${workspaceId}/complete_upload`;
}

/**
 * General purpose file storage URL constructor
 * @param workspaceId - The workspace ID
 * @param viewId - Optional view ID
 * @param fileId - Optional file ID
 * @returns Complete file storage URL
 */
export function constructFileStorageUrl(workspaceId: string, viewId?: string, fileId?: string): string {
  const base = `${getFileStorageBaseUrl()}/${workspaceId}/v1/blob`;

  if (viewId && fileId) {
    return `${base}/${viewId}/${fileId}`;
  }

  if (viewId) {
    return `${base}/${viewId}`;
  }

  if (fileId) {
    return `${base}/${fileId}`;
  }

  return base;
}

/**
 * Resolves a file URL or ID into a complete accessible URL.
 * If the input is already a URL (http/https), it returns it as is.
 * If it's a file ID, it constructs the AppFlowy file storage URL.
 * Device-local paths return an empty string because Web cannot read them.
 *
 * @param urlOrId - The file URL or ID
 * @param workspaceId - The workspace ID
 * @param viewId - The view ID
 * @returns The resolved complete URL
 */
export function resolveFileUrl(urlOrId: string | undefined, workspaceId: string, viewId: string): string {
  if (!urlOrId || isLocalFilePath(urlOrId)) return '';

  if (isFileURL(urlOrId) || /^(?:blob:|data:)/i.test(urlOrId)) {
    return urlOrId;
  }

  return getAppFlowyFileUrl(workspaceId, viewId, urlOrId);
}

/** Desktop paths identify files on that device, not objects in cloud storage. */
export function isLocalFilePath(value: string | undefined): boolean {
  if (!value || isFileURL(value)) return false;

  // Keep relative AppFlowy API URLs above, and recognize macOS/Linux paths,
  // Windows drive/UNC paths, and file URIs even on old blocks without a type.
  return /^(?:file:|[a-z]:[\\/]|[\\/]|\.{1,2}[\\/])/i.test(value.trim());
}
