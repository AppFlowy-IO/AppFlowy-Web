/** Authenticated Cloud transport. All presentation bodies are explicit allowlisted DTOs. */
import axios, { type AxiosRequestConfig } from 'axios';

import { getAxiosInstance } from '@/application/services/js-services/http';
import { captureTokenSession, isTokenSessionCurrent } from '@/application/session/token';
import { getErrorMessage } from '@/utils/errors';

import { presentationErrorMessage, presentationMessage, type FileOperation } from './presentation-errors';
import { templateUploadSizeMessage } from './presentation-policy';

import type {
  Artifact, ArtifactPage, AssessmentInput, AssessmentResponse, DeckFeedback, GenerationRequest, JobStatus,
  MindMapStyle, PresentationScope, PresentationSession, PresentationStatus, ReviewedStyle,
  ServerSlidePlan, SlideHistoryPage, SourceEnvelope, StoredSession, TemplateCandidate, TemplatePicture, VersionedId,
} from './server-contract';
import type { DeckScene } from './server-scene';
import type { MindMap } from './types';

export type WorkspaceScope = Pick<PresentationScope, 'workspaceId'> | string;
const segment = encodeURIComponent;
const base = (scope: WorkspaceScope) => `/api/presentation/${segment(typeof scope === 'string' ? scope : scope.workspaceId)}`;

/** Cloud reason and retry details survive HTTP errors and the legacy HTTP-200 error envelope. */
export class PresentationAPIError extends Error {
  readonly name = 'PresentationAPIError';
  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number,
    public readonly retryable = false,
    public readonly details: unknown = null,
    public readonly serverCode?: number,
    public readonly retryAfterSecs?: number,
  ) { super(message); }
}

/** Wording for a reply whose reason this client does not know. */
function unknownReasonMessage(value: Record<string, unknown>, status: number, temporary: boolean): string {
  // Another layer answered. Its numeric code has shared wording and its message is a diagnostic.
  if (typeof value.reason !== 'string') return getErrorMessage({ response: { status, data: value } });
  // Cloud repeats the reason as the message unless it wrote a sentence for the reader.
  return typeof value.message === 'string' && value.message !== value.reason ? value.message
    : presentationMessage(temporary ? 'unavailable' : 'general');
}

function errorFromBody(body: unknown, status: number, retryAfter?: unknown, operation?: FileOperation): PresentationAPIError {
  const value = body && typeof body === 'object' ? body as Record<string, unknown> : {};
  const reason = typeof value.reason === 'string' ? value.reason
    : typeof value.message === 'string' ? value.message : 'PRESENTATION_REQUEST_FAILED';
  const delay = typeof retryAfter === 'string' ? Number(retryAfter) : undefined;
  const limit = value.details && typeof value.details === 'object' ? (value.details as { maxBytes?: unknown }).maxBytes : undefined;
  const sizeMessage = reason === 'TEMPLATE_TOO_LARGE' && typeof limit === 'number' && Number.isFinite(limit) && limit > 0
    ? templateUploadSizeMessage(limit) : undefined;
  // Without a reason, a layer in front of Cloud answered. Its limit or outage is short and says nothing about the request.
  const retryable = value.retryable === true || (value.retryable === undefined && !value.reason && (status === 429 || status >= 500));

  return new PresentationAPIError(
    sizeMessage ?? presentationErrorMessage(reason, operation) ?? unknownReasonMessage(value, status, retryable),
    reason, status, retryable, value.details,
    typeof value.code === 'number' ? value.code : undefined,
    delay !== undefined && Number.isFinite(delay) && delay >= 0 ? delay : undefined,
  );
}

async function bodyValue(value: unknown): Promise<unknown> {
  if (value instanceof Blob) {
    try { return JSON.parse(await value.text()); } catch { return undefined; }
  }

  return value;
}

/** Uses the application's token-refresh and runtime-base client, never a local proxy/mock. */
export async function presentationRequest<T>(config: AxiosRequestConfig, operation?: FileOperation): Promise<T> {
  const client = getAxiosInstance();

  if (!client) throw new PresentationAPIError(presentationMessage('signIn'), 'AUTH_REQUIRED', 401);
  const session = captureTokenSession();

  try {
    const response = await client.request({ ...config, skipResponseCache: true });

    // Another tab can renew the sign-in of the same member. The answer is still theirs.
    if (captureTokenSession().userId !== session.userId) throw new DOMException(presentationMessage('signIn'), 'AbortError');
    if (config.responseType === 'blob') return response as T;
    const body = response.data;

    if (!body || body.code !== 0) throw errorFromBody(body, response.status, response.headers?.['retry-after'], operation);
    return body.data as T;
  } catch (error) {
    if (error instanceof PresentationAPIError || (error instanceof DOMException && error.name === 'AbortError')) throw error;
    if (axios.isCancel(error)) throw new DOMException('The operation was aborted.', 'AbortError');
    if (axios.isAxiosError(error)) {
      if (error.response) throw errorFromBody(await bodyValue(error.response.data), error.response.status, error.response.headers?.['retry-after'], operation);
      throw new PresentationAPIError(presentationMessage('offline'), 'TRANSPORT_ERROR', 0, true);
    }

    // The shared client holds a request back when another tab renews the sign-in before it is sent.
    if (!isTokenSessionCurrent(session) && captureTokenSession().userId === session.userId) return presentationRequest<T>(config, operation);
    throw error;
  }
}

/** This client draws slides that the model laid out, also on the pages of a template. A mind map has no slides. */
const slideParams = (task: GenerationRequest['task']) => task === 'slides' ? { compositeSlides: true } : undefined;

export const getPresentationStatus = (
  scope: WorkspaceScope, signal?: AbortSignal, params?: { sourcePageId: string; slideRequestId?: string; mindmapRequestId?: string }
) => presentationRequest<PresentationStatus>({ url: `${base(scope)}/status`, signal, params });
export const resolveSources = (scope: WorkspaceScope, input: AssessmentInput, signal?: AbortSignal) =>
  presentationRequest<SourceEnvelope>({ url: `${base(scope)}/sources`, method: 'POST', data: input, signal });
export const assessSources = (scope: WorkspaceScope, input: AssessmentInput, signal?: AbortSignal) =>
  presentationRequest<AssessmentResponse>({
    url: `${base(scope)}/slides/assess`, method: 'POST', data: input,
    params: slideParams('slides'), signal,
  });
export const submitGeneration = (scope: WorkspaceScope, input: GenerationRequest, signal?: AbortSignal) =>
  presentationRequest<JobStatus>({ url: `${base(scope)}/generate`, method: 'POST', data: input, skipTransportRetry: true, params: slideParams(input.task), signal });
export const getJob = (scope: WorkspaceScope, id: string, signal?: AbortSignal) =>
  presentationRequest<JobStatus>({ url: `${base(scope)}/jobs/${segment(id)}`, signal });
export const cancelJob = (scope: WorkspaceScope, id: string, signal?: AbortSignal) =>
  presentationRequest<JobStatus>({ url: `${base(scope)}/jobs/${segment(id)}`, method: 'DELETE', signal });
export const readArtifact = <T = ServerSlidePlan | MindMap | ReviewedStyle>(scope: WorkspaceScope, id: string, version?: number, signal?: AbortSignal, skipTransportRetry?: boolean) =>
  presentationRequest<Artifact<T>>({ url: `${base(scope)}/artifacts/${segment(id)}`, params: { version }, signal, skipTransportRetry });
export const deleteArtifact = (scope: WorkspaceScope, id: string, expectedVersion: number, signal?: AbortSignal) =>
  presentationRequest<{ deleted: true }>({ url: `${base(scope)}/artifacts/${segment(id)}`, method: 'DELETE', params: { expectedVersion }, signal });
export const listArtifactVersions = (scope: WorkspaceScope, id: string, before?: number, limit = 30, signal?: AbortSignal) =>
  presentationRequest<Artifact[]>({ url: `${base(scope)}/artifacts/${segment(id)}/versions`, params: { before, limit }, signal });
export const listArtifacts = (scope: WorkspaceScope, kind: 'deck' | 'map' | 'style', after?: string, limit = 30, signal?: AbortSignal) =>
  presentationRequest<ArtifactPage>({ url: `${base(scope)}/artifacts`, params: { kind, after, limit }, signal });
export const listDecks = (scope: WorkspaceScope, after?: string, limit = 30, signal?: AbortSignal, pageId?: string) =>
  presentationRequest<ArtifactPage>({ url: `${base(scope)}/decks`, params: { after, limit, ...(pageId && { pageId }) }, signal });
export const listMaps = (scope: WorkspaceScope, after?: string, limit = 30, signal?: AbortSignal, pageId?: string) =>
  presentationRequest<ArtifactPage>({ url: `${base(scope)}/map`, params: { after, limit, ...(pageId && { pageId }) }, signal });
export const listStyleRecords = (scope: WorkspaceScope, after?: string, limit = 30, signal?: AbortSignal) =>
  presentationRequest<ArtifactPage>({ url: `${base(scope)}/styles`, params: { after, limit }, signal });
export const getSession = (scope: WorkspaceScope, signal?: AbortSignal) =>
  presentationRequest<StoredSession | null>({ url: `${base(scope)}/session`, signal });
export const saveSession = (scope: WorkspaceScope, expectedRevision: number, session: PresentationSession, signal?: AbortSignal) =>
  presentationRequest<StoredSession>({ url: `${base(scope)}/session`, method: 'PUT', data: { expectedRevision, session }, signal });
export const importMap = (scope: WorkspaceScope, input: Omit<AssessmentInput, 'style'> & { id: string; map: MindMap; sourceMapping: Record<string, string>; style?: MindMapStyle }, signal?: AbortSignal) =>
  presentationRequest<Artifact<MindMap>>({ url: `${base(scope)}/map/import`, method: 'POST', data: input, signal });
export const editMap = (scope: WorkspaceScope, input: { id: string; expectedVersion: number; map: MindMap; style?: MindMapStyle }, signal?: AbortSignal) =>
  presentationRequest<Artifact<MindMap>>({ url: `${base(scope)}/map/${segment(input.id)}`, method: 'PUT', data: { expectedVersion: input.expectedVersion, map: input.map, style: input.style }, signal });
export const importDeck = (scope: WorkspaceScope, input: AssessmentInput & { id: string; deck: ServerSlidePlan }, signal?: AbortSignal) =>
  presentationRequest<Artifact<ServerSlidePlan>>({ url: `${base(scope)}/decks`, method: 'POST', data: input, signal });
export async function uploadTemplate(scope: WorkspaceScope, file: File, signal?: AbortSignal): Promise<TemplateCandidate> {
  return presentationRequest({ url: `${base(scope)}/template`, method: 'POST', params: { filename: file.name }, data: file,
    headers: { 'Content-Type': file.type || 'application/octet-stream' }, signal }, 'template');
}

export const reviewStyle = (scope: WorkspaceScope, id: string, expectedVersion: number, style: ReviewedStyle, signal?: AbortSignal, company?: boolean) =>
  presentationRequest<Artifact<ReviewedStyle>>({ url: `${base(scope)}/styles/${segment(id)}/review`, method: 'PUT', data: { expectedVersion, style, ...(company !== undefined && { company }) }, signal });

export const analyzeTemplate = (scope: WorkspaceScope, id: string, expectedVersion: number, signal?: AbortSignal) =>
  presentationRequest<Artifact<ReviewedStyle>>({ url: `${base(scope)}/styles/${segment(id)}/analyze`, method: 'POST', data: { expectedVersion }, signal });
export const getArtifactScene = (scope: WorkspaceScope, id: string, version: number, signal?: AbortSignal) =>
  presentationRequest<DeckScene>({ url: `${base(scope)}/artifacts/${segment(id)}/scene`, params: { version }, signal });

async function readPicture(url: string, version: number, revision: string, signal?: AbortSignal): Promise<Blob> {
  const response = await presentationRequest<{ data: Blob }>({ url, params: { version, revision }, responseType: 'blob', signal });

  return response.data;
}

export const getArtifactAsset = (scope: WorkspaceScope, id: string, version: number, assetId: string, revision: string, signal?: AbortSignal) =>
  readPicture(`${base(scope)}/artifacts/${segment(id)}/assets/${segment(assetId)}`, version, revision, signal);
/** A picture that a template names, also before it is reviewed or a deck uses it. An older server answers 404. */
export const getStyleAsset = (scope: WorkspaceScope, { id, version }: VersionedId, { assetId, revision }: TemplatePicture, signal?: AbortSignal) =>
  readPicture(`${base(scope)}/styles/${segment(id)}/assets/${segment(assetId)}`, version, revision, signal);

export const getDeckFeedback = (scope: WorkspaceScope, id: string, version: number, signal?: AbortSignal) =>
  presentationRequest<DeckFeedback>({ url: `${base(scope)}/artifacts/${segment(id)}/feedback`, params: { version }, signal });
export const saveDeckFeedback = (scope: WorkspaceScope, id: string, { version, rating }: DeckFeedback) =>
  presentationRequest<DeckFeedback>({ url: `${base(scope)}/artifacts/${segment(id)}/feedback`, method: 'PUT', data: { version, rating } });

export const listSlideHistory = (scope: PresentationScope, after?: string, limit = 30, signal?: AbortSignal) =>
  presentationRequest<SlideHistoryPage>({ url: `${base(scope)}/slides/history`, params: { pageId: scope.pageId, after, limit }, signal });
/** Deletes one version of a deck for everybody. The version before it becomes the current one, if it was that. */
export const deleteDeckVersion = (scope: WorkspaceScope, { id, version }: VersionedId) =>
  presentationRequest<{ deleted: true }>({ url: `${base(scope)}/artifacts/${segment(id)}/versions/${version}`, method: 'DELETE' });

export const submitExport = (scope: WorkspaceScope, artifact: VersionedId, requestId: string, signal?: AbortSignal) =>
  presentationRequest<JobStatus>({ url: `${base(scope)}/download`, method: 'POST', data: { requestId, artifact }, signal }, 'export');

export const findReusableResult = (scope: WorkspaceScope, request: GenerationRequest, signal?: AbortSignal) =>
  presentationRequest<JobStatus | null>({ url: `${base(scope)}/reusable`, method: 'POST', data: request, params: slideParams(request.task), signal });
export async function downloadExport(scope: WorkspaceScope, jobId: string, signal?: AbortSignal): Promise<{ blob: Blob; fileName: string }> {
  const response = await presentationRequest<{ data: Blob; headers: Record<string, string> }>({ url: `${base(scope)}/exports/${segment(jobId)}/download`, responseType: 'blob', signal }, 'export');
  const blob = response.data;

  // HTTP 200 can also carry a legacy error envelope or a sign-in page.
  if (!(blob instanceof Blob) || !blob.size || blob.type.startsWith('text/') || blob.type.includes('json')) {
    throw new PresentationAPIError(presentationMessage('exportFailed'), 'PRESENTATION_FILE_INVALID', 400);
  }

  const fileName = /filename="([^"\r\n]+)"/.exec(response.headers['content-disposition'] || '')?.[1] || 'presentation.pptx';

  return { blob, fileName: fileName.replace(/[/\\]/g, '_') };
}
