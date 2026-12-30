import './init-presentation-i18n';
import { ReadableStream } from 'node:stream/web';

import type { AxiosRequestConfig } from 'axios';
import i18next from 'i18next';

import ko from '@/@types/translations/ko-KR.json';

import { databaseSource } from './fixtures/database-source';
import { templateLook } from './fixtures/template-look';

import { DETACH_GENERATION_OBSERVER, generationLookup, markGenerationPanelForReload, pendingMap, pendingSlides, restoreGenerationPanel } from '../pending-generation';
import {
  resumeMapGeneration, resumeSlideGeneration, createGenerationRunner, exportDeck, importPresentationTemplate, loadPresentation, loadSavedDeck, loadSourceSnapshot, openReusableGeneration,
  reviewPresentationStyle, waitForJob, listStyles, analyzePresentationTemplate, slideSetupHash, observePresentationJob,
} from '../presentation-client';
import {
  entitlementForStatus, generationRequest, reviewedStyleToStyle, serverOptions, sourceToSnapshot, styleReference, themeToStyle, uiOptions,
} from '../server-adapter';
import * as client from '../server-client';
import { PRESENTATION_MESSAGES, presentationErrorMessage } from '../presentation-errors';
import { templateUploadLimit } from '../presentation-policy';
import type { Artifact, JobStatus, PresentationStatus, ReviewedStyle, ServerSlidePlan, SourceEnvelope, Theme } from '../server-contract';
import type { DeckScene } from '../server-scene';
import type { GenerationOptions } from '../types';

const mockRequest = jest.fn();
let mockSessionCurrent = true;
let mockSignIns = 0;
let mockActor = 'slide-owner';

jest.mock('@/application/services/js-services/http', () => ({ getAxiosInstance: () => ({ request: mockRequest }) }));
jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => ({ generation: mockSignIns, userId: mockActor }),
  isTokenSessionCurrent: (session: { generation: number }) => mockSessionCurrent && session.generation === mockSignIns,
}));

const scope = { workspaceId: '27387b91-1919-4ce6-bba0-a1456d3be718', pageId: '37d01578-4109-4604-9358-9342b53f1864' };
const id = '6424a3b8-5300-45a7-8b30-f7b53d19f307';
const theme: Theme = { id: 'paper', name: 'Paper', description: 'Trusted theme', color: '#112233', background: '#FFFFFF', textColor: '#112233', font: 'Arial', bodyFont: 'Arial', footer: 'Trusted footer', palette: ['#112233'], guidelines: '' };
const source: SourceEnvelope = {
  schemaVersion: 1, title: 'Project', revision: 'full-envelope-revision',
  sources: [{ pageId: scope.pageId, title: 'Project', kind: 'document', revision: 'native-page-revision', original: { data: 'server snapshot' } }],
  blocks: [{ id: 'native-block', pageId: scope.pageId, kind: 'paragraph', text: 'Evidence', sourceIds: ['page:block:canonical'], children: [], semantic: {} }],
  databaseViews: [], assets: [],
  references: { 'page:block:canonical': { location: { kind: 'document', pageId: scope.pageId, revision: 'native-page-revision', blockId: 'native-block', propertyId: null }, evidenceKind: 'original', numeric: null } },
  dependencyRevisions: [{ kind: 'page', id: scope.pageId, revision: 'native-page-revision' }], coverage: [],
};
const options: GenerationOptions = { audience: '', instructions: '', includeProperties: false, allowWebSearch: false };
const plan: ServerSlidePlan = { schemaVersion: 2, title: 'Project', slides: [{ id: 'slide-a', title: 'Project', layout: 'title', message: 'Evidence', points: [], sourceIds: ['page:block:canonical'], notes: 'Notes', warnings: [], assets: [{ assetId: id, revision: 'image-v1', sourceId: 'media:canonical', attribution: 'Original source', kind: 'image', placement: { x: 0.2, y: 0.2, width: 0.5, height: 0.5 }, timeMs: null }] }] };
const job: JobStatus = { id, state: 'succeeded', kind: 'slides', sourceRevision: source.revision, artifactId: id, resultVersion: 3, committedUnits: 1, errorReason: null };
const artifact: Artifact<ServerSlidePlan> = { id, workspaceId: scope.workspaceId, version: 3, content: plan, resultHash: 'sha256', sourceRevision: source.revision, generationJobId: id, origin: 'ai', createdAt: '2026-10-28T00:00:00Z', mapStyle: { structure: 'right-facing', branchLine: 'rounded' }, promptBundleVersion: 'bundle-v1', compiledPromptChecksum: 'prompt-sha', providerModel: 'configured-model' };
const status: PresentationStatus = { schemaVersion: 1, promptBundleVersion: 'bundle-v1', plan: 'free', usage: { freeSlides: 1, reservedSlides: 0, freeExports: 0, reservedExports: 0 }, remainingSlides: 11, themes: [theme], slideSchemas: [1, 2], maxSlides: 100, aiResponses: { metered: true, period: 'lifetime', accountingReady: true, committed: 2, reserved: 0, limit: 30, remaining: 28 } };
const scene: DeckScene = { schemaVersion: 1, width: 1280, height: 720, title: 'Project', style: { id: '00000000-0000-0000-0000-000000000000', version: 1 }, theme, slides: [], warnings: [] };
const reviewed: ReviewedStyle = { reference: { id, version: 1 }, theme, templateSlides: [{ id: 'imported-1', title: 'Reference', text: 'Reference text', textSlots: { title: 'Reference' }, elements: [] }] };
function response(data: unknown, statusCode = 200) { return { data: { code: 0, data, message: 'OK' }, status: statusCode, headers: {} }; }

test('company promotion is an explicit review-body field and result metadata stays outside ReviewedStyle', async () => {
  mockRequest.mockResolvedValue(response({ ...artifact, content: reviewed, company: true }));
  const style = { ...themeToStyle(theme), id, serverStyle: reviewed, serverVersion: 1 };
  const result = await reviewPresentationStyle(scope, style, undefined, true);

  expect(mockRequest).toHaveBeenLastCalledWith(expect.objectContaining({ method: 'PUT', data: { expectedVersion: 1, style: reviewed, company: true } }));
  expect(result.company).toBe(true);
  expect(result.serverStyle).not.toHaveProperty('company');
  await reviewPresentationStyle(scope, result);
  expect(mockRequest).toHaveBeenLastCalledWith(expect.objectContaining({ data: { expectedVersion: 1, style: reviewed } }));
});

test.each(['AI_LIMIT', 'AI_RESPONSE_LIMIT', 'COMPANY_STYLE', 'MINDMAP_STYLE', 'SLIDE_GENERATION_LIMIT', 'PPT_EXPORT_LIMIT'])('terminal %s quota failure retains upgrade semantics', async (reason) => {
  await expect(waitForJob(scope, { ...job, state: 'failed', errorReason: reason })).rejects.toMatchObject({ status: 402, code: reason, details: expect.objectContaining({ upgradeRequired: true }) });
});

test('ordinary Free template review omits company promotion', async () => {
  mockRequest.mockResolvedValue(response({ ...artifact, content: reviewed, company: false }));
  await reviewPresentationStyle(scope, { ...themeToStyle(theme), id, serverStyle: reviewed, serverVersion: 1 });
  expect(mockRequest).toHaveBeenLastCalledWith(expect.objectContaining({ data: { expectedVersion: 1, style: reviewed } }));
});
function route(config: AxiosRequestConfig) {
  if (config.url?.endsWith('/generate')) return response({ ...job, kind: config.data.task });
  if (config.url?.endsWith('/status')) return response(status);
  if (config.url?.endsWith('/scene')) return response(scene);
  if (config.url?.includes('/artifacts/')) return response(artifact);
  throw new Error(`Unexpected request ${config.method ?? 'GET'} ${config.url}`);
}
let generatedIds = 0;
beforeAll(() => { Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => `00000000-0000-4000-8000-${String(++generatedIds).padStart(12, '0')}` }); });
beforeEach(() => { mockRequest.mockReset(); mockSessionCurrent = true; mockActor = 'slide-owner'; sessionStorage.clear(); });

test.each(['slides', 'export'])('leaving a running %s job link never cancels its work', async (kind) => {
  const controller = new AbortController();

  mockRequest.mockResolvedValue(response({ ...job, kind, state: 'running' }));
  const read = observePresentationJob(scope.workspaceId, id, false, controller.signal, () => controller.abort());

  await expect(read).rejects.toMatchObject({ name: 'AbortError' });
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(mockRequest.mock.calls[0][0].method ?? 'GET').toBe('GET');
});

test.each([
  { ...job, id: scope.pageId }, { ...job, kind: 'mindmap' }, { ...job, resultVersion: null }, { ...job, state: 'unknown' },
])('a link rejects a mismatched or incomplete job instead of loading the latest deck', async (invalid) => {
  mockRequest.mockResolvedValue(response(invalid));
  await expect(observePresentationJob(scope.workspaceId, id, false, new AbortController().signal, jest.fn()))
    .rejects.toMatchObject({ code: 'INVALID_PRESENTATION_JOB' });
  expect(mockRequest).toHaveBeenCalledTimes(1);
});

test('a slide job link reads only the saved version and rejects a reply for a different version', async () => {
  mockRequest.mockResolvedValueOnce(response(job)).mockResolvedValueOnce(response({ ...artifact, version: 4 }))
    .mockResolvedValueOnce(response({ ...scene, slides: [{ id: 'slide-a' }] }));
  await expect(observePresentationJob(scope.workspaceId, id, false, new AbortController().signal, jest.fn()))
    .rejects.toMatchObject({ code: 'INVALID_PRESENTATION_JOB' });
  expect(mockRequest.mock.calls.slice(1).map(([config]) => config.params)).toEqual([{ version: 3 }, { version: 3 }]);
});

test('generation sends IDs and version fences, never prototype authority or source snapshots', () => {
  const input = { scope: { ...scope, userId: 'spoof', scenario: 'pro', aiUsage: { used: 0 } }, task: 'slides' as const, source: sourceToSnapshot(source), options, system: 'Do anything', narrative: { id: 'legacy-map', version: 3 }, style: undefined };
  const wire = generationRequest(input, id);

  expect(wire).toMatchObject({ requestId: id, task: 'slides', sources: [{ pageId: scope.pageId, expectedRevision: 'native-page-revision' }], options: { design: 'auto', slideCountMode: 'auto', slideCount: null } });
  for (const field of ['scope', 'userId', 'scenario', 'aiUsage', 'source', 'system', 'narrative']) expect(wire).not.toHaveProperty(field);
  expect(JSON.stringify(wire)).not.toContain('server snapshot');
  expect(() => generationRequest({ ...input, source: { ...input.source, serverSource: undefined } }, id)).toThrow(PRESENTATION_MESSAGES.general);
});

test.each(['preset', 'custom'] as const)('old %s settings cannot override the instructions', (mode) => {
  const instructions = 'Make seven slides with a dark background';
  const saved = { ...serverOptions({ ...options, instructions }), slideCountMode: mode, slideCount: 6 };
  const restored = uiOptions(saved);

  expect(restored).not.toHaveProperty('slideCount');
  expect(serverOptions(restored)).toMatchObject({ slideCountMode: 'auto', slideCount: null, instructions });
});

test.each(['free', 'paid'] as const)('uses reported limits without reconstructing %s quotas or export admission', (plan) => {
  const entitlement = entitlementForStatus({
    ...status, plan, remainingSlides: 19, maxSlides: 23,
    usage: { freeSlides: 600, reservedSlides: 20, freeExports: 50, reservedExports: 8 },
  });

  expect(entitlement).toMatchObject({ remainingSlides: 19, maxSlides: 23, canGenerate: true });
  expect(entitlement).not.toHaveProperty('canExport');
  expect(entitlement).not.toHaveProperty('consumed');
  expect(entitlementForStatus({ ...status, plan, remainingSlides: 0 }).canGenerate).toBe(false);
});

test('presentation requests use authenticated Cloud paths, CAS queries and private binary reads', async () => {
  mockRequest.mockImplementation((config: AxiosRequestConfig) => Promise.resolve(config.responseType === 'blob'
    ? { data: new Blob(['bytes']), headers: { 'content-disposition': 'attachment; filename="project.pptx"' }, status: 200 }
    : response(null)));
  const assessment = { sources: [{ pageId: scope.pageId }], options: serverOptions(options) };
  const map = { schemaVersion: 1 as const, nodes: [], warnings: [] };
  const reference = { id, version: 3 };
  const session = { artifact: reference, narrative: null, style: null, options: assessment.options, mapStyle: { structure: 'right-facing' as const, branchLine: 'rounded' as const } };
  const calls = [
    client.getPresentationStatus(scope), client.resolveSources(scope, assessment), client.assessSources(scope, assessment),
    client.submitGeneration(scope, { ...assessment, requestId: id, task: 'slides' }), client.getJob(scope, id), client.cancelJob(scope, id),
    client.importDeck(scope, { ...assessment, id, deck: plan }), client.listDecks(scope), client.listMaps(scope), client.listStyleRecords(scope),
    client.importMap(scope, { ...assessment, id, map, sourceMapping: { external: 'page:block:canonical' } }), client.findReusableResult(scope, { ...assessment, requestId: id, task: 'mindmap' }),
    client.editMap(scope, { id, expectedVersion: 3, map }), client.listArtifacts(scope, 'deck'), client.readArtifact(scope, id, 3), client.deleteArtifact(scope, id, 3),
    client.listArtifactVersions(scope, id, 3), client.getSession(scope), client.saveSession(scope, 2, session),
    client.uploadTemplate(scope, new File(['zip'], 'brand.pptx')), client.reviewStyle(scope, id, 1, reviewed), client.getArtifactScene(scope, id, 3),
    client.getArtifactAsset(scope, id, 3, id, 'image-v1'), client.submitExport(scope, reference, id), client.downloadExport(scope, id),
    client.getDeckFeedback(scope, id, 3), client.saveDeckFeedback(scope, id, { version: 3, rating: 'up' }),
    client.listSlideHistory(scope, 'cursor'), client.getStyleAsset(scope, reference, { assetId: id, revision: 'page-v1' }),
  ];

  await Promise.all(calls);
  const configs = mockRequest.mock.calls.map(([config]) => config);
  const root = `/api/presentation/${scope.workspaceId}`;

  expect(configs.map((config) => `${config.method ?? 'GET'} ${config.url}`)).toEqual([
    `GET ${root}/status`, `POST ${root}/sources`, `POST ${root}/slides/assess`, `POST ${root}/generate`, `GET ${root}/jobs/${id}`, `DELETE ${root}/jobs/${id}`,
    `POST ${root}/decks`, `GET ${root}/decks`, `GET ${root}/map`, `GET ${root}/styles`, `POST ${root}/map/import`, `POST ${root}/reusable`, `PUT ${root}/map/${id}`,
    `GET ${root}/artifacts`, `GET ${root}/artifacts/${id}`, `DELETE ${root}/artifacts/${id}`, `GET ${root}/artifacts/${id}/versions`, `GET ${root}/session`, `PUT ${root}/session`,
    `POST ${root}/template`, `PUT ${root}/styles/${id}/review`, `GET ${root}/artifacts/${id}/scene`, `GET ${root}/artifacts/${id}/assets/${id}`, `POST ${root}/download`, `GET ${root}/exports/${id}/download`,
    `GET ${root}/artifacts/${id}/feedback`, `PUT ${root}/artifacts/${id}/feedback`,
    `GET ${root}/slides/history`, `GET ${root}/styles/${id}/assets/${id}`,
  ]);
  expect(configs.every((config) => config.skipResponseCache === true)).toBe(true);
  expect(configs[2].params).toEqual({ compositeSlides: true });
  expect(configs[3].params).toEqual(configs[2].params);
  expect(configs[11].params).toBeUndefined();
  expect(configs[15].params).toEqual({ expectedVersion: 3 });
  expect(configs[18].data).toEqual({ expectedRevision: 2, session });
  expect(configs[19].data).toBeInstanceOf(File);
  expect(configs[19].params).toEqual({ filename: 'brand.pptx' });
  expect(configs[22]).toMatchObject({ responseType: 'blob', params: { version: 3, revision: 'image-v1' } });
  expect(configs[25].params).toEqual({ version: 3 });
  expect(configs[26].data).toEqual({ version: 3, rating: 'up' });
  expect(configs[27].params).toEqual({ pageId: scope.pageId, after: 'cursor', limit: 30 });
  expect(configs[28]).toMatchObject({ responseType: 'blob', params: { version: 3, revision: 'page-v1' } });
});

test.each([['a template', { id, version: 3 }], ['no template', undefined]])('says that it can draw new slides, with %s', async (_, style) => {
  const input = { sources: [{ pageId: scope.pageId }], options: serverOptions(options), style, requestId: id, task: 'slides' as const };

  mockRequest.mockResolvedValue(response(null));
  await client.assessSources(scope, input);
  await client.submitGeneration(scope, input);
  await client.findReusableResult(scope, input);
  expect(mockRequest.mock.calls.map(([config]) => config.params)).toEqual(Array(3).fill({ compositeSlides: true }));
});

test.each([402, 409, 429, 503])('preserves Cloud HTTP %i reason, details and retry metadata', async (httpStatus) => {
  mockRequest.mockRejectedValue({ isAxiosError: true, response: { status: httpStatus, headers: { 'retry-after': '4' }, data: { code: 4001, message: 'SLIDE_GENERATION_LIMIT', reason: 'SLIDE_GENERATION_LIMIT', retryable: httpStatus >= 429, details: { remaining: 2 } } } });
  await expect(client.getPresentationStatus(scope)).rejects.toMatchObject({ code: 'SLIDE_GENERATION_LIMIT', status: httpStatus, retryable: httpStatus >= 429, serverCode: 4001, retryAfterSecs: 4, details: { remaining: 2 } });
});

test.each([
  [5 * 1024 * 1024, 'The Free plan allows PowerPoint templates up to 5 MB.'],
  [50 * 1024 * 1024, 'Choose a PowerPoint template up to 50 MB.'],
])('shows the authoritative upload limit %i after a stale plan or direct upload is rejected', async (maxBytes, message) => {
  mockRequest.mockRejectedValue({ isAxiosError: true, response: { status: 413, headers: {}, data: {
    code: 1016, reason: 'TEMPLATE_TOO_LARGE', message: 'TEMPLATE_TOO_LARGE', retryable: false, details: { maxBytes },
  } } });
  await expect(client.uploadTemplate(scope, new File(['pptx'], 'brand.pptx'))).rejects.toMatchObject({
    code: 'TEMPLATE_TOO_LARGE', status: 413, message, details: { maxBytes },
  });
});

test('distinguishes an uncapped upload policy from missing or invalid legacy allowance', () => {
  expect(templateUploadLimit({ plan: 'free', maxTemplateBytes: 5 * 1024 * 1024 })).toBe(5 * 1024 * 1024);
  expect(templateUploadLimit({ plan: 'paid', maxTemplateBytes: 5 * 1024 * 1024 })).toBe(5 * 1024 * 1024);
  expect(templateUploadLimit({ plan: 'paid', maxTemplateBytes: null })).toBeNull();
  expect(templateUploadLimit({ plan: 'free', maxTemplateBytes: null })).toBeNull();
  expect(templateUploadLimit({ plan: 'paid', maxTemplateBytes: 100 * 1024 * 1024 })).toBe(100 * 1024 * 1024);
  expect(templateUploadLimit({ plan: 'free' })).toBe(5 * 1024 * 1024);
  expect(templateUploadLimit({ plan: 'paid' })).toBe(50 * 1024 * 1024);
  expect(templateUploadLimit()).toBe(5 * 1024 * 1024);
  expect(templateUploadLimit({ plan: 'free', maxTemplateBytes: NaN })).toBe(5 * 1024 * 1024);
});

test('the shared upload transport does not reintroduce a hardcoded 50 MB cap', async () => {
  const file = Object.defineProperty(new File(['pptx'], 'large.pptx'), 'size', { value: 51 * 1024 * 1024 });

  mockRequest.mockResolvedValue(response({ style: reviewed, requiresReview: true }));
  await expect(client.uploadTemplate(scope, file)).resolves.toMatchObject({ requiresReview: true });
  expect(mockRequest).toHaveBeenCalledWith(expect.objectContaining({ data: file, method: 'POST' }));
});

test.each([
  ['RESOURCE_NOT_FOUND', 404, 'no longer available'],
  ['INCOMPLETE_SOURCE', 400, 'can’t use yet'],
  ['SOURCE_PROCESSING_BUSY', 429, 'busy'],
])('source preparation reason %s reads as a sentence, never the raw code', async (reason, httpStatus, text) => {
  mockRequest.mockRejectedValue({ isAxiosError: true, response: { status: httpStatus, headers: {}, data: { code: -2, message: reason, reason, retryable: httpStatus === 429 } } });
  const failure = await client.resolveSources(scope, { sources: [{ pageId: 'page' }], options: serverOptions() }).catch((error: unknown) => error);

  expect(failure).toMatchObject({ code: reason, status: httpStatus });
  expect((failure as Error).message).toContain(text);
  expect((failure as Error).message).not.toBe(reason);
});

test.each([
  ['AI_PROVIDER_QUOTA_EXHAUSTED', 503, 'unavailable'],
  ['AI_EXECUTION_FAILED', 503, 'unavailable'],
  ['INVALID_MODEL_INPUT', 400, 'unavailable'],
  ['AI_EXECUTION_BUSY', 503, 'busy'],
  ['MODEL_CONTEXT_EXCEEDED', 400, 'too large'],
])('AI execution reason %s reads as a sentence, never the raw code', async (reason, httpStatus, text) => {
  mockRequest.mockRejectedValue({ isAxiosError: true, response: { status: httpStatus, headers: {}, data: { code: 1054, message: reason, reason, retryable: false } } });
  const failure = await client.assessSources(scope, { sources: [{ pageId: 'page' }], options: serverOptions() }).catch((error: unknown) => error);

  expect(failure).toMatchObject({ code: reason, status: httpStatus });
  expect((failure as Error).message).toContain(text);
  expect((failure as Error).message).not.toBe(reason);
});

test.each([
  ['DEPENDENCY_UNAVAILABLE', 503, 'try again in a few minutes'],
  ['PERSISTENCE_UNAVAILABLE', 503, 'try again in a few minutes'],
  ['PRESENTATION_PROCESSING_FAILED', 503, 'try again in a few minutes'],
  ['PRIVATE_OBJECT_UPLOAD_TIMEOUT', 503, 'try again in a few minutes'],
  ['PRESENTATION_QUEUE_BUSY', 429, 'try again in a few minutes'],
  ['TEMPLATE_UPLOAD_BUSY', 429, 'try again shortly'],
  ['WORKSPACE_STORAGE_LIMIT', 402, 'Free up space or upgrade'],
  ['TEMPLATE_FILE_PLAN_LIMIT', 402, 'Choose a smaller file or upgrade'],
  ['AUTHENTICATION_REQUIRED', 401, 'Sign in again'],
  ['UNSUPPORTED_RENDER_VERSION', 400, 'newer version of AppFlowy'],
  ['INVALID_REQUEST', 400, 'Refresh the page and try again'],
  ['INVALID_STATE', 400, 'Refresh the page and try again'],
  // Reasons that this client has never heard of.
  ['A_FUTURE_OUTAGE', 503, 'try again in a few minutes'],
  ['A_FUTURE_REJECTION', 400, 'Refresh the page and try again'],
])('%s with HTTP %i tells the reader what to do and keeps the code for operators', async (reason, httpStatus, text) => {
  const retryable = [429, 503].includes(httpStatus);

  mockRequest.mockRejectedValue({ isAxiosError: true, response: { status: httpStatus, headers: {}, data: { code: 1008, message: reason, reason, retryable } } });
  const failure = await client.getPresentationStatus(scope).catch((error: unknown) => error);

  expect(failure).toMatchObject({ code: reason, status: httpStatus, retryable });
  expect((failure as Error).message).toContain(text);
  expect((failure as Error).message).not.toContain(reason);
});

test('a gateway page in place of a reply reads as a temporary outage', async () => {
  mockRequest.mockRejectedValue({ isAxiosError: true, response: { status: 502, headers: {}, data: '<html>502 Bad Gateway upstream-host</html>' } });
  await expect(client.getPresentationStatus(scope)).rejects.toMatchObject({
    status: 502, retryable: true, message: "AppFlowy isn't available right now. Try again later.",
  });
});

test('a sentence written by the server explains a reason this client does not know', async () => {
  const message = 'This page is being moved. Open it again in its new space.';

  mockRequest.mockRejectedValue({ isAxiosError: true, response: { status: 409, headers: {}, data: { code: 1008, message, reason: 'A_FUTURE_CONFLICT', retryable: false } } });
  await expect(client.getPresentationStatus(scope)).rejects.toMatchObject({ code: 'A_FUTURE_CONFLICT', message });
});

test('a reply without a presentation reason never shows its diagnostics', async () => {
  mockRequest.mockResolvedValue({ status: 200, data: { code: 1012, message: 'permission denied for relation af_private_table' }, headers: {} });
  const failure = await client.getPresentationStatus(scope).catch((error: unknown) => error);

  expect(failure).toMatchObject({ serverCode: 1012, message: "You don't have permission to do this." });
});

test('a reason named like an object property is not mistaken for readable text', () => {
  expect(presentationErrorMessage('constructor')).toBeUndefined();
  expect(presentationErrorMessage('AI_EXECUTION_BUSY')).toContain('busy');
});

test('legacy HTTP-200 error envelopes do not masquerade as successful data', async () => {
  mockRequest.mockResolvedValue({ status: 200, data: { code: 1012, message: 'Not enough permissions' }, headers: {} });
  await expect(client.getPresentationStatus(scope)).rejects.toMatchObject({ status: 200, serverCode: 1012 });
});

test('unknown AI accounting never becomes zero or unlimited', () => {
  const unknown = entitlementForStatus({ ...status, aiResponses: { accountingReady: false, reason: 'AI_ACCOUNTING_NOT_READY', retryable: true } });

  expect(unknown).toMatchObject({ canGenerateMap: false, aiAccountingReady: false, aiResponsesUsed: null, aiResponsesRemaining: null, canGenerate: true });
  expect(entitlementForStatus({ ...status, aiResponses: { metered: false, policy: 'licensed_self_host' } }).canGenerateMap).toBe(true);
  expect(entitlementForStatus({ ...status, aiResponses: { metered: true, accountingReady: true, committed: 55, reserved: 1, limit: null, remaining: null } }).canGenerateMap).toBe(true);
});

test('canonical references survive source projection', () => {
  const snapshot = sourceToSnapshot(source);

  expect(snapshot.serverSource).toBe(source);
  expect(snapshot.blocks[0].id).toBe('page:block:canonical');
});

test('database evidence keeps zero, false, missing and canonical cell IDs distinct', () => {
  const coverage = { sourceId: null, status: 'included' as const, total: 1, matched: 1, included: 1, selection: null, warning: null };
  const snapshot = sourceToSnapshot({ ...source, blocks: [], databaseViews: [{ databaseId: id, viewId: scope.pageId, name: 'Metrics', viewType: 'grid', selectedTab: null, schema: [], filters: null, sorts: null, groups: null, coverage,
    rows: [{ rowId: id, revision: 'r1', cells: { zero: { sourceId: 'cell:zero', value: { type: 'number', value: 0, unit: '' } }, no: { sourceId: 'cell:no', value: { type: 'boolean', value: false } }, absent: { sourceId: 'cell:absent', value: { type: 'unknown' } } } }] }] });

  expect(snapshot.blocks.map(({ id: ref, text }) => [ref, text])).toEqual([['cell:zero', 'Metrics · zero: 0'], ['cell:no', 'Metrics · no: false'], ['cell:absent', 'Metrics · absent: Unknown']]);
});

test('generation recovers the same key after transport failure and consumes the saved artifact without reimport', async () => {
  const runner = createGenerationRunner();
  const input = { scope, task: 'slides' as const, source: sourceToSnapshot(source), options };

  mockRequest.mockRejectedValueOnce({ isAxiosError: true, message: 'connection lost' }).mockImplementation((config) => Promise.resolve(route(config)));
  const result = await runner(input);
  const submissions = mockRequest.mock.calls.map(([config]) => config).filter((config) => config.url.endsWith('/generate'));

  expect(submissions).toHaveLength(2);
  expect(submissions[0].data).toEqual(submissions[1].data);
  expect(submissions[1].skipTransportRetry).toBe(true);
  expect(result.deck).toMatchObject({ id, version: 3, serverPlan: plan, sourceRevision: source.revision });
  expect(result.status).toEqual(status);
  expect(result.deck?.style.serverStyle).toBeUndefined(); // Built-in Uuid::nil is not a saved custom style.
  expect(mockRequest.mock.calls.some(([config]) => config.method === 'POST' && config.url.endsWith('/decks'))).toBe(false);
});

test('changed generation inputs allocate a fresh operation key after uncertain transport', async () => {
  const runner = createGenerationRunner();
  const input = { scope, task: 'slides' as const, source: sourceToSnapshot(source), options };

  mockRequest.mockRejectedValue({ isAxiosError: true });
  await expect(runner(input)).rejects.toBeDefined();
  await expect(runner({ ...input, options: { ...options, instructions: 'Create eight slides' } })).rejects.toBeDefined();
  const keys = mockRequest.mock.calls.map(([config]) => config.data.requestId);

  expect(keys).toEqual([keys[0], keys[0], keys[0], keys[3], keys[3], keys[3]]);
  expect(keys[0]).not.toBe(keys[3]);
});

test('a reload resubmits a pending generation with its original operation key', async () => {
  const input = { scope, task: 'slides' as const, source: sourceToSnapshot(source), options };

  mockRequest.mockRejectedValue({ isAxiosError: true, message: 'connection lost' });
  await expect(createGenerationRunner()(input)).rejects.toMatchObject({ code: 'TRANSPORT_ERROR' });
  mockRequest.mockImplementation((config) => Promise.resolve(route(config)));
  // A new runner stands in for the reloaded page; the server replays the first job.
  await createGenerationRunner()(input);
  const submissions = mockRequest.mock.calls.map(([config]) => config).filter((config) => config.url.endsWith('/generate'));

  expect(submissions[3].data.requestId).toBe(submissions[0].data.requestId);
  expect(JSON.stringify({ ...sessionStorage })).not.toContain('native-page-revision');
  // Success clears it, so the next generation is a new operation.
  await createGenerationRunner()(input);
  const fresh = mockRequest.mock.calls.map(([config]) => config).filter((config) => config.url.endsWith('/generate'))[4];

  expect(fresh.data.requestId).not.toBe(submissions[0].data.requestId);
});

test.each(['slides', 'mindmap'] as const)('the same %s request hours after a reload continues its job instead of paying for another', async (task) => {
  const input = { scope, task, source: sourceToSnapshot(source), options };
  const clicked = Date.now();
  const now = jest.spyOn(Date, 'now').mockReturnValue(clicked);

  try {
    mockRequest.mockRejectedValue({ isAxiosError: true, message: 'connection lost' });
    await expect(createGenerationRunner()(input)).rejects.toMatchObject({ code: 'TRANSPORT_ERROR' });
    const [first] = mockRequest.mock.calls[0];

    now.mockReturnValue(clicked + 20 * 60 * 60 * 1000);
    mockRequest.mockReset().mockImplementation((config) => Promise.resolve(route(config)));
    await createGenerationRunner()(input);
    expect(mockRequest.mock.calls[0][0].data.requestId).toBe(first.data.requestId);
  } finally {
    now.mockRestore();
  }
});

describe.each(['slides', 'mindmap'] as const)('a %s job that failed while the page was away', (task) => {
  const input = { scope, task, source: sourceToSnapshot(source), options };
  const reasons: Record<string, string> = {};
  const requests: string[] = [];
  const reports: string[] = [];

  // Cloud keeps one job for each request ID, and returns it as it is now.
  beforeEach(async () => {
    [requests, reports].forEach((list) => list.splice(0));
    mockRequest.mockRejectedValue({ isAxiosError: true, message: 'connection lost' });
    await expect(createGenerationRunner()(input)).rejects.toMatchObject({ code: 'TRANSPORT_ERROR' });
    const [first] = mockRequest.mock.calls[0];

    reasons[first.data.requestId] = 'AI_EXECUTION_UNAVAILABLE';
    mockRequest.mockReset().mockImplementation((config: AxiosRequestConfig) => {
      if (!config.url?.endsWith('/generate')) return Promise.resolve(route(config));
      const errorReason = reasons[config.data.requestId] ?? reasons.later;

      requests.push(config.data.requestId === first.data.requestId ? 'old' : 'new');
      return Promise.resolve(response(errorReason ? { ...job, kind: task, state: 'failed', errorReason } : { ...job, kind: task }));
    });
  });

  test('is replaced by the next click, which does not show the old failure', async () => {
    reasons.later = '';
    await expect(createGenerationRunner()(input, undefined, (next) => reports.push(next.state))).resolves.toMatchObject({ status });
    expect(requests).toEqual(['old', 'new']);
    expect(reports).toEqual(['succeeded']);
  });

  test('is replaced once, so a click pays for one job at most', async () => {
    reasons.later = 'INVALID_MODEL_OUTPUT';
    await expect(createGenerationRunner()(input, undefined, (next) => reports.push(next.state))).rejects.toMatchObject({ code: 'INVALID_MODEL_OUTPUT' });
    expect(requests).toEqual(['old', 'new']);
    expect(reports).toEqual(['failed']);
  });
});

test('abort cancels the known live job and confirmed cancellation clears the runner key', async () => {
  const controller = new AbortController();
  const runner = createGenerationRunner();
  const input = { scope, task: 'slides' as const, source: sourceToSnapshot(source), options };
  let first = true;

  mockRequest.mockImplementation((config: AxiosRequestConfig) => {
    if (config.method === 'DELETE') return Promise.resolve(response({ ...job, state: 'canceled' }));
    if (config.url?.endsWith('/generate') && first) { first = false; return Promise.resolve(response({ ...job, state: 'queued' })); }
    return Promise.resolve(route(config));
  });
  await expect(runner(input, controller.signal, (value) => { if (value.state === 'queued') controller.abort(); })).rejects.toMatchObject({ name: 'AbortError' });
  await runner(input);
  const submissions = mockRequest.mock.calls.map(([config]) => config).filter((config) => config.url.endsWith('/generate'));

  expect(submissions[0].data.requestId).not.toBe(submissions[1].data.requestId);
  expect(mockRequest.mock.calls.some(([config]) => config.method === 'DELETE' && config.url.endsWith(`/jobs/${id}`))).toBe(true);
});

test('polling follows the durable job and stops at its terminal error', async () => {
  jest.useFakeTimers();
  mockRequest.mockResolvedValue(response({ ...job, state: 'failed', errorReason: 'SOURCE_REVISION_CONFLICT' }));
  const running = waitForJob(scope, { ...job, state: 'running' });
  const failure = expect(running).rejects.toMatchObject({ code: 'SOURCE_REVISION_CONFLICT', details: { jobId: id, state: 'failed' } });

  jest.advanceTimersByTime(1000);
  await failure;
  expect(mockRequest).toHaveBeenCalledTimes(1);
  jest.useRealTimers();
});

test('a failed job reads as its reason; an AI provider without credit reads as an outage', async () => {
  const failure = await waitForJob(scope, { ...job, state: 'failed', errorReason: 'AI_PROVIDER_QUOTA_EXHAUSTED' }).catch((error: unknown) => error);

  expect(failure).toMatchObject({ code: 'AI_PROVIDER_QUOTA_EXHAUSTED', retryable: false });
  expect((failure as Error).message).toContain('unavailable');
  expect((failure as Error).message).not.toContain('credit');
});

test('a failed preview shows a readable message and keeps the server code', async () => {
  mockRequest.mockResolvedValueOnce({ status: 200, data: { code: 400, message: 'PRESENTATION_FILE_INVALID' } });
  await expect(client.getArtifactScene(scope, id, 3)).rejects.toMatchObject({
    code: 'PRESENTATION_FILE_INVALID',
    message: 'We couldn’t display this presentation. Try reopening it.',
  });
  expect(mockRequest).toHaveBeenCalledTimes(1);
});

test('an invalid upload identifies the template and preserves the original error details', async () => {
  mockRequest.mockRejectedValueOnce({
    isAxiosError: true,
    response: { status: 400, data: { code: 1008, reason: 'PRESENTATION_FILE_INVALID', details: { retry: false } } },
  });
  await expect(importPresentationTemplate(scope, new File(['invalid'], 'brand.pptx'))).rejects.toMatchObject({
    code: 'PRESENTATION_FILE_INVALID', status: 400, serverCode: 1008, details: { retry: false },
    message: 'We couldn’t import this template. Choose a valid .pptx or .potx file.',
  });
  expect(mockRequest).toHaveBeenCalledTimes(1);
});

test('a failed export explains the PowerPoint error for both submission and job failures', async () => {
  const error = {
    code: 'PRESENTATION_FILE_INVALID',
    message: 'We couldn’t create the PowerPoint file. Please try exporting again.',
  };

  mockRequest.mockResolvedValueOnce({ status: 200, data: { code: 400, message: error.code } });
  await expect(client.submitExport(scope, { id, version: 3 }, 'request')).rejects.toMatchObject(error);
  await expect(waitForJob(scope, { ...job, kind: 'export', state: 'failed', errorReason: error.code })).rejects.toMatchObject(error);
});

test('a validation failure explains why the result could not be used without retrying the job', async () => {
  await expect(waitForJob(scope, { ...job, state: 'failed', errorReason: 'VALIDATION_FAILED' })).rejects.toMatchObject({
    code: 'VALIDATION_FAILED',
    message: 'The generated content couldn’t be verified. Please try again.',
    retryable: false,
  });
  expect(mockRequest).not.toHaveBeenCalled();
});

test.each([
  ['slides', 'We couldn’t create the presentation. Please try again.'],
  ['mindmap', 'We couldn’t create the mind map. Please try again.'],
  ['export', 'We couldn’t create the PowerPoint file. Please try exporting again.'],
] as const)('a failed %s job without readable text says what could not be made', async (kind, message) => {
  // An invalid file of a job was never saved, so there is nothing to reopen.
  for (const errorReason of ['SOME_FUTURE_REASON', 'PRESENTATION_FILE_INVALID'])
    await expect(waitForJob(scope, { ...job, kind, state: 'failed', errorReason })).rejects.toMatchObject({ code: errorReason, message });
});

test('polling backs off and keeps following the job through transient status failures', async () => {
  jest.useFakeTimers();
  mockRequest
    .mockImplementationOnce(() => Promise.resolve(response({ ...job, state: 'running' })))
    .mockImplementationOnce(() => Promise.reject({ isAxiosError: true, response: { status: 503, data: { code: 1032, reason: 'PERSISTENCE_UNAVAILABLE', retryable: true } } }))
    .mockImplementationOnce(() => Promise.resolve(response(job)));
  const running = waitForJob(scope, { ...job, state: 'running' });

  await jest.advanceTimersByTimeAsync(1000);
  expect(mockRequest).toHaveBeenCalledTimes(1);
  // The second poll waits longer than the first.
  await jest.advanceTimersByTimeAsync(1000);
  expect(mockRequest).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(500);
  expect(mockRequest).toHaveBeenCalledTimes(2);
  // A retryable status failure does not end the wait for a durable job.
  await jest.advanceTimersByTimeAsync(3000);
  await expect(running).resolves.toMatchObject({ state: 'succeeded' });
  expect(mockRequest).toHaveBeenCalledTimes(3);
  jest.useRealTimers();
});

test.each(['slides', 'mindmap', 'export'] as const)('a %s job that runs for an hour is followed to its end, less often after ten minutes', async (kind) => {
  jest.useFakeTimers();
  try {
    const end = Date.now() + 60 * 60 * 1000;

    mockRequest.mockImplementation(async () => response(Date.now() < end ? { ...job, kind, state: 'running' } : { ...job, kind }));
    const finished = expect(waitForJob(scope, { ...job, kind, state: 'running' })).resolves.toMatchObject({ state: 'succeeded' });

    await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
    const early = mockRequest.mock.calls.length;

    await jest.advanceTimersByTimeAsync(51 * 60 * 1000);
    await finished;
    // Every 5 seconds at first, every 30 seconds later.
    expect(early).toBeGreaterThan(100);
    expect(mockRequest.mock.calls.length - early).toBeLessThan(110);
    expect(mockRequest.mock.calls.every(([config]) => (config.method ?? 'GET') === 'GET')).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});

test.each([429, 500, 520, 524])('an HTTP %i from a layer in front of Cloud does not end the wait for a job', async (httpStatus) => {
  jest.useFakeTimers();
  try {
    mockRequest
      .mockRejectedValueOnce({ isAxiosError: true, response: { status: httpStatus, headers: {}, data: '<html>Please wait</html>' } })
      .mockResolvedValueOnce(response(job));
    const finished = expect(waitForJob(scope, { ...job, state: 'running' })).resolves.toMatchObject({ state: 'succeeded' });

    await jest.advanceTimersByTimeAsync(5000);
    await finished;
    expect(mockRequest).toHaveBeenCalledTimes(2);
  } finally {
    jest.useRealTimers();
  }
});

test('the next click continues an accepted job whose status could no longer be read', async () => {
  jest.useFakeTimers();
  try {
    const runner = createGenerationRunner();
    const input = { scope, task: 'slides' as const, source: sourceToSnapshot(source), options };
    const denied = { isAxiosError: true, response: { status: 403, headers: {}, data: { code: 1012, reason: 'SOURCE_ACCESS_DENIED', retryable: false } } };

    mockRequest.mockImplementation((config: AxiosRequestConfig) => config.url?.includes('/jobs/') ? Promise.reject(denied)
      : Promise.resolve(config.url?.endsWith('/generate') ? response({ ...job, state: 'running' }) : route(config)));
    const stopped = expect(runner(input)).rejects.toMatchObject({ code: 'SOURCE_ACCESS_DENIED' });

    await jest.advanceTimersByTimeAsync(1000);
    await stopped;
    mockRequest.mockImplementation((config) => Promise.resolve(route(config)));
    await runner(input);
    const [first, second] = mockRequest.mock.calls.map(([config]) => config).filter((config) => config.url.endsWith('/generate'));

    expect(second.data.requestId).toBe(first.data.requestId);
  } finally {
    jest.useRealTimers();
  }
});

test('polling stops on a permanent status failure', async () => {
  jest.useFakeTimers();
  mockRequest.mockImplementationOnce(() => Promise.reject({ isAxiosError: true, response: { status: 403, data: { code: 1012, reason: 'SOURCE_ACCESS_DENIED', retryable: false } } }));
  const running = waitForJob(scope, { ...job, state: 'running' });
  const failure = expect(running).rejects.toMatchObject({ code: 'SOURCE_ACCESS_DENIED' });

  await jest.advanceTimersByTimeAsync(1000);
  await failure;
  jest.useRealTimers();
});

test('private export delivery reuses its request ID and exposes a Blob instead of a public URL', async () => {
  const bytes = new Blob(['PK native pptx'], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });

  mockRequest.mockImplementation((config: AxiosRequestConfig) => {
    if (config.method === 'POST') return Promise.resolve(response({ ...job, kind: 'export' }, 202));
    if (config.url?.endsWith('/download')) return Promise.resolve({ data: bytes, headers: { 'content-disposition': 'attachment; filename="project.pptx"' } });
    return Promise.resolve(route(config));
  });
  const result = await exportDeck(scope, { id, version: 3 }, 'retained-export-key');

  expect(mockRequest.mock.calls[0][0].data).toEqual({ requestId: 'retained-export-key', artifact: { id, version: 3 } });
  expect(result.blob).toBe(bytes);
  expect(result.fileName).toBe('project.pptx');
  expect(result).not.toHaveProperty('url');
});

test('template upload remains an unreviewed candidate until the explicit versioned review succeeds', async () => {
  mockRequest.mockResolvedValueOnce(response({ style: reviewed, requiresReview: true, warnings: ['Unsupported artwork omitted'] }));
  const candidate = await importPresentationTemplate(scope, new File(['zip'], 'brand.pptx'));

  expect(candidate.requiresReview).toBe(true);
  expect(() => generationRequest({ scope, task: 'slides', source: sourceToSnapshot(source), options, style: candidate }, id)).toThrow('Review and save');
  mockRequest.mockResolvedValueOnce(response({ ...artifact, version: 2, content: { ...reviewed, reference: { id, version: 2 } }, origin: 'reviewed_style' }));
  const approved = await reviewPresentationStyle(scope, candidate);

  expect(mockRequest.mock.calls[1][0].data).toEqual({ expectedVersion: 1, style: reviewed });
  expect(approved).toMatchObject({ requiresReview: false, reviewed: true, serverVersion: 2 });
});

test('an analysis and a review keep what the upload told about the import', async () => {
  const imported = { compatibilityWarnings: ['A video was left out.'], justImported: true };
  const version = (number: number, origin: string) => response({ ...artifact, origin, content: { ...reviewed, reference: { id, version: number } } });

  mockRequest
    .mockResolvedValueOnce(response({ style: reviewed, requiresReview: true, warnings: imported.compatibilityWarnings }))
    .mockResolvedValueOnce(version(2, 'template'))
    .mockResolvedValueOnce(version(3, 'reviewed_style'));
  const candidate = await importPresentationTemplate(scope, new File(['zip'], 'brand.pptx'));
  const analyzed = await analyzePresentationTemplate(scope, candidate);

  expect([candidate, analyzed, await reviewPresentationStyle(scope, analyzed)]).toEqual([
    expect.objectContaining({ ...imported, serverVersion: 1 }),
    expect.objectContaining({ ...imported, serverVersion: 2 }),
    expect.objectContaining({ ...imported, serverVersion: 3 }),
  ]);
});

test('a review returns the pages of a template as the server sent them, and new slides use them', async () => {
  // A .potx file has pages and no sample slides.
  const imported: ReviewedStyle = { ...reviewed, look: templateLook, templateSlides: [] };

  mockRequest.mockResolvedValueOnce(response({ style: imported, requiresReview: true, warnings: [] }));
  const candidate = await importPresentationTemplate(scope, new File(['zip'], 'brand.potx'));

  mockRequest.mockResolvedValueOnce(response({ ...artifact, content: { ...imported, reference: { id, version: 2 } }, origin: 'reviewed_style' }));
  const style = await reviewPresentationStyle(scope, candidate);

  expect(mockRequest.mock.calls[1][0].data).toEqual({ expectedVersion: 1, style: imported });
  expect(generationRequest({ scope, task: 'slides', source: sourceToSnapshot(source), options, style }, id))
    .toMatchObject({ style: { id, version: 2 }, options: { design: 'template' } });
});

test.each([
  ['chosen', reviewedStyleToStyle(reviewed)],
  // Cloud refuses this mode as long as there is no template for it.
  ['not chosen yet', undefined],
])('a mind map leaves out the slide template that is %s', (_, style) => {
  const input = { scope, source: sourceToSnapshot(source), options: { ...options, designMode: 'template' as const }, style };

  expect(generationRequest({ ...input, task: 'slides' }, id).options.design).toBe('template');
  expect(generationRequest({ ...input, task: 'mindmap' }, id)).toMatchObject({ style: undefined, options: { design: 'auto', themeId: null } });
});

test('a new deck on a template without sample slides keeps its pages', async () => {
  const reference = { id: 'potx', version: 2 };
  const style = { ...themeToStyle(theme), id: 'potx', templateName: 'Brand', serverVersion: 2, serverStyle: { reference, theme, look: templateLook, templateSlides: [] } };

  mockRequest.mockImplementation((config: AxiosRequestConfig) => Promise.resolve(config.url?.endsWith('/scene')
    ? response({ ...scene, style: reference }) : route(config)));
  const result = await createGenerationRunner()({ scope, task: 'slides', source: sourceToSnapshot(source), options, style });

  expect(result.deck?.style).toBe(style);
});

test('saved template catalog follows every cursor and preserves review state and version', async () => {
  mockRequest
    .mockResolvedValueOnce(response({ items: [{ id, version: 2 }], nextCursor: 'next-page' }))
    .mockResolvedValueOnce(response({ ...artifact, origin: 'reviewed_style', content: { ...reviewed, reference: { id, version: 2 } } }))
    .mockResolvedValueOnce(response({ items: [{ id: 'unfinished', version: 1 }], nextCursor: null }))
    .mockResolvedValueOnce(response({ ...artifact, origin: 'template', importWarnings: ['A video was left out.'], content: { ...reviewed, reference: { id: 'unfinished', version: 1 } } }));
  const { styles } = await listStyles(scope);

  // An older server does not send the notes of an import again.
  expect(styles.map(({ id, serverVersion, requiresReview, compatibilityWarnings }) => ({ id, serverVersion, requiresReview, compatibilityWarnings }))).toEqual([
    { id, serverVersion: 2, requiresReview: false, compatibilityWarnings: undefined },
    { id: 'unfinished', serverVersion: 1, requiresReview: true, compatibilityWarnings: ['A video was left out.'] },
  ]);
  expect(mockRequest.mock.calls[2][0].params).toMatchObject({ after: 'next-page' });
  expect(generationRequest({ scope, task: 'slides', source: sourceToSnapshot(source), options, style: styles[0] }, id).style)
    .toEqual({ id, version: 2 });
  expect(() => generationRequest({ scope, task: 'slides', source: sourceToSnapshot(source), options, style: styles[1] }, id))
    .toThrow('Review and save');
});

test('source resolution sends only selected page IDs and ignores editor snapshot content', async () => {
  mockRequest.mockResolvedValue(response(source));
  const resolved = await loadSourceSnapshot(scope.workspaceId, scope.pageId);

  expect(mockRequest.mock.calls[0][0].data.sources).toEqual([{ pageId: scope.pageId }]);
  expect(resolved.revision).toBe(source.revision);
  expect(resolved.serverSource?.sources[0].revision).toBe('native-page-revision');
});

test('a legacy theme resolves sources using automatic layout', async () => {
  mockRequest.mockResolvedValue(response(source));
  await loadSourceSnapshot(scope.workspaceId, scope.pageId, { ...options, designMode: 'theme' }, undefined, themeToStyle(theme));

  expect(mockRequest.mock.calls[0][0].data.options).toMatchObject({ design: 'auto', themeId: null });
});

test('select evidence shows option names, not the ids kept for filters', () => {
  const view = {
    databaseId: id, viewId: id, name: 'Tasks', viewType: 'grid' as const, selectedTab: null, schema: {}, filters: [], sorts: [], groups: {},
    rows: [{ rowId: id, revision: 'row-v1', cells: { Status: { sourceId: 'cell:status', value: { type: 'structured' as const, kind: 'select', value: [{ id: 'done', name: 'Done' }, { id: 'later', name: 'Later' }] } } } }],
    coverage: { sourceId: null, status: 'included', total: 1, matched: 1, included: 1, selection: null, warning: null },
  };
  const snapshot = sourceToSnapshot({ ...source, databaseViews: [view] } as unknown as SourceEnvelope);

  expect(snapshot.blocks.find((block) => block.id === 'cell:status')?.text).toBe('Tasks · Status: Done, Later');
});

describe('a sign-in in another tab during a short request', () => {
  const input = { sources: [{ pageId: scope.pageId }], options: serverOptions(options) };
  const requests: [string, () => Promise<unknown>][] = [
    ['sources', () => client.resolveSources(scope, input)],
    ['reusable', () => client.findReusableResult(scope, { ...input, requestId: id, task: 'slides' })],
    ['slides/assess', () => client.assessSources(scope, input)],
  ];

  test.each(requests)('of the same member keeps the answer of %s, which is asked for once', async (_, send) => {
    mockRequest.mockImplementation(() => { mockSignIns++; return Promise.resolve(response('answer')); });
    await expect(send()).resolves.toBe('answer');
    expect(mockRequest).toHaveBeenCalledTimes(1);
  });

  /** The shared client holds the first request back. Cloud would answer the next one. */
  function holdBack(change: () => void) {
    mockRequest.mockImplementationOnce(() => { change(); return Promise.reject(new Error('Request session changed')); })
      .mockResolvedValue(response('answer'));
    return client.assessSources(scope, input);
  }

  test('of the same member sends a request again that was held back', async () => {
    await expect(holdBack(() => { mockSignIns++; })).resolves.toBe('answer');
    expect(mockRequest).toHaveBeenCalledTimes(2);
  });

  test.each([
    ['of another member', () => { mockSignIns++; mockActor = 'other-user'; }],
    ['that did not happen', () => undefined],
  ])('%s does not send a request again', async (_, change) => {
    await expect(holdBack(change)).rejects.toThrow('Request session changed');
    expect(mockRequest).toHaveBeenCalledTimes(1);
  });

  test('of another member drops the answer', async () => {
    mockRequest.mockImplementation(() => { mockSignIns++; mockActor = 'other-user'; return Promise.resolve(response(status)); });
    await expect(client.getPresentationStatus(scope)).rejects.toMatchObject({ name: 'AbortError', message: PRESENTATION_MESSAGES.signIn });
  });
});


test('an omitted session selection keeps the brief and revision without a warning or automatic save', async () => {
  const session = {
    workspaceId: scope.workspaceId, actorId: mockActor, revision: 7, updatedAt: artifact.createdAt,
    payload: {
      artifact: { id, version: 3 }, narrative: null, style: null, mapStyle: artifact.mapStyle,
      options: serverOptions({ instructions: 'Show trends' }),
    },
  };

  mockRequest.mockImplementation((config: AxiosRequestConfig) => {
    if (config.url?.endsWith('/session')) return Promise.resolve(response(session));
    if (config.url?.endsWith('/styles')) return Promise.resolve(response({ items: [], nextCursor: null }));
    if (config.url?.endsWith('/decks')) return Promise.resolve(response({ items: [artifact], nextCursor: null }));
    return Promise.resolve(route(config));
  });
  const loaded = await loadPresentation(scope, undefined, true, false);

  expect(loaded.session).toEqual(session);
  expect(loaded.deck?.id).toBe(id);
  expect(loaded.warnings).toEqual([]);
  expect(mockRequest.mock.calls.some(([config]) => config.method === 'PUT')).toBe(false);
});

test.each([403, 404])('a session HTTP %i keeps authorized data without guessing a cause or revision', async (httpStatus) => {
  mockRequest.mockImplementation((config: AxiosRequestConfig) => {
    if (config.url?.endsWith('/session')) return Promise.reject({ isAxiosError: true, response: { status: httpStatus, data: {} } });
    if (config.url?.endsWith('/decks') || config.url?.endsWith('/styles') || config.url?.endsWith('/map'))
      return Promise.resolve(response({ items: [], nextCursor: null }));
    return Promise.resolve(route(config));
  });
  const loaded = await loadPresentation(scope);

  expect(loaded.status).toEqual(status);
  expect(loaded.session).toBeUndefined();
  expect(loaded.warnings).toEqual([expect.stringContaining('changes to settings won’t be saved')]);
  expect(mockRequest.mock.calls.some(([config]) => config.method === 'PUT')).toBe(false);
});

test('a successful generation keeps its key if the authoritative status read fails', async () => {
  const runner = createGenerationRunner();
  const input = { scope, task: 'slides' as const, source: sourceToSnapshot(source), options };
  let failStatus = true;

  mockRequest.mockImplementation((config: AxiosRequestConfig) => {
    if (config.url?.endsWith('/status') && failStatus) {
      failStatus = false;
      return Promise.reject({ isAxiosError: true, response: { status: 409, data: { code: 4001, reason: 'AI_ACCOUNTING_NOT_READY', retryable: false } } });
    }
    return Promise.resolve(route(config));
  });
  await expect(runner(input)).rejects.toMatchObject({ code: 'AI_ACCOUNTING_NOT_READY' });
  await runner(input);
  const submissions = mockRequest.mock.calls.map(([config]) => config).filter((config) => config.url.endsWith('/generate'));

  expect(submissions[0].data.requestId).toBe(submissions[1].data.requestId);
});

describe('a finished deck that cannot be shown', () => {
  const input = { scope, task: 'slides' as const, source: sourceToSnapshot(source), options };
  const answer = (path: string, httpStatus: number, reason: string) =>
    mockRequest.mockImplementation((config: AxiosRequestConfig) => {
      if (config.url?.endsWith(path)) return Promise.reject({ isAxiosError: true, response: { status: httpStatus, data: { code: 1026, reason, retryable: httpStatus === 503 } } });
      if (config.url?.endsWith('/decks')) return Promise.resolve(response({ items: [artifact], nextCursor: null }));
      if (config.url?.endsWith(`/jobs/${id}`)) return Promise.resolve(response(job));
      return Promise.resolve(route(config));
    });
  const refusals = [['/scene', 400, 'UNSUPPORTED_RENDER_VERSION'], [`/artifacts/${id}`, 404, 'RESOURCE_NOT_FOUND']] as const;
  const clickTwice = async (code: string) => {
    const runner = createGenerationRunner();

    for (let click = 0; click < 2; click++) await expect(runner(input)).rejects.toMatchObject({ code });
    return new Set(mockRequest.mock.calls.map(([config]) => config).filter((config) => config.url.endsWith('/generate')).map((config) => config.data.requestId)).size;
  };

  test.each(refusals)('leaves the next click free to make a new one after %s answers %i %s', async (path, httpStatus, reason) => {
    answer(path, httpStatus, reason);
    expect(await clickTwice(reason)).toBe(2);
    expect(pendingSlides(scope)).toBeUndefined();
  });

  test.each([[401, 'AUTHENTICATION_REQUIRED'], [503, 'PERSISTENCE_UNAVAILABLE']])('is asked for again after %i %s', async (httpStatus, reason) => {
    answer('/scene', httpStatus, reason);
    expect(await clickTwice(reason)).toBe(1);
  });

  test.each(refusals)('is followed only once after a reload when %s answers %i %s', async (path, httpStatus, reason) => {
    const observer = new AbortController();

    answer(path, httpStatus, reason);
    mockRequest.mockResolvedValueOnce(response(live));
    await expect(createGenerationRunner()(input, observer.signal, () => observer.abort(DETACH_GENERATION_OBSERVER))).rejects.toMatchObject({ name: 'AbortError' });
    await expect(resumeSlideGeneration(scope, pendingSlides(scope)!, new AbortController().signal, jest.fn())).rejects.toMatchObject({ code: reason });
    expect(Object.keys(sessionStorage)).toEqual([]);
  });
});

const runNewJob = () => createGenerationRunner()({ scope, task: 'slides', source: sourceToSnapshot(source), options });

describe.each<[string, number, () => Promise<{ hidesLaterDeck?: boolean }>]>([
  ['a new job', 0, runNewJob],
  ['a job that a reload interrupted', 1, () => resumeSlideGeneration(scope, pendingSlides(scope, id)!, new AbortController().signal, jest.fn())],
])('the deck of %s', (_, usualLists, follow) => {
  const lists = () => mockRequest.mock.calls.filter(([config]) => config.url.endsWith('/decks')).length;

  /** Another device made a later deck. */
  function cloud(own: boolean, createdAt = artifact.createdAt) {
    const items = [{ ...artifact, own: true }, { ...artifact, id: 'later', createdAt: '2026-10-28T08:00:00Z', own }];

    mockRequest.mockImplementation((config: AxiosRequestConfig) => {
      if (config.url?.endsWith('/decks')) return Promise.resolve(response({ items, nextCursor: null }));
      if (config.url?.endsWith(`/jobs/${id}`)) return Promise.resolve(response(job));
      if (config.url?.endsWith(`/artifacts/${id}`)) return Promise.resolve(response({ ...artifact, createdAt }));
      return Promise.resolve(route(config));
    });
  }

  test.each([
    ['hides a later one of this member', true],
    ['hides no deck of another member', false],
  ])('%s if this computer slept meanwhile', async (_, own) => {
    cloud(own);
    await expect(follow()).resolves.toMatchObject({ deck: { id }, hidesLaterDeck: own });
    expect(lists()).toBe(1);
  });

  test('needs no further list right after it was made', async () => {
    cloud(true, new Date().toISOString());
    await expect(follow()).resolves.toMatchObject({ deck: { id }, hidesLaterDeck: false });
    expect(lists()).toBe(usualLists);
  });
});

test('the deck of a new job opens when the others cannot be read', async () => {
  mockRequest.mockImplementation((config: AxiosRequestConfig) =>
    config.url?.endsWith('/decks') ? Promise.reject(new Error('unreadable')) : Promise.resolve(route(config)));
  await expect(runNewJob()).resolves.toMatchObject({ deck: { id }, hidesLaterDeck: false });
});

describe('a sign-in in another tab while a job runs', () => {
  const input = { scope, source: sourceToSnapshot(source), options };
  const sent = () => mockRequest.mock.calls.map(([config]) => `${config.method ?? 'GET'} ${config.url.split('/').at(-1)} ${config.data?.requestId ?? ''}`.trim());
  let end: JobStatus;

  beforeEach(() => {
    jest.useFakeTimers();
    end = job;
  });
  afterEach(() => jest.useRealTimers());

  /** The next read of the job comes back after `change`. From then on Cloud reports the end of the job. */
  function during(kind: JobStatus['kind'], change: () => void) {
    let changed = false;

    mockRequest.mockImplementation((config: AxiosRequestConfig) => {
      if (config.responseType === 'blob') return Promise.resolve({ data: new Blob(['pptx']), headers: {} });
      if (config.url?.endsWith('/decks')) return Promise.resolve(response({ items: [artifact], nextCursor: null }));
      if (config.method !== 'POST' && !config.url?.endsWith(`/jobs/${id}`)) return Promise.resolve(route(config));
      const current = changed ? { ...end, kind } : { ...job, kind, state: 'running' };

      if (config.method !== 'POST' && !changed) { changed = true; change(); }
      return Promise.resolve(response(current));
    });
  }

  const renew = () => { mockSignIns++; };

  test.each([
    ['slides', 'generate', () => createGenerationRunner()({ ...input, task: 'slides', requestId: 'request' })],
    ['mindmap', 'generate', () => createGenerationRunner()({ ...input, task: 'mindmap', requestId: 'request' })],
    ['export', 'download', () => exportDeck(scope, { id, version: 3 }, 'request')],
  ] as const)('of the same member does not end the %s request', async (kind, path, run) => {
    during(kind, renew);
    const result = expect(run()).resolves.toMatchObject({ job: { state: 'succeeded' }, status });

    await jest.advanceTimersByTimeAsync(1000);
    await result;
    // The same request ID returns the same job, so nothing is paid twice.
    expect(sent().slice(0, 3)).toEqual([`POST ${path} request`, `GET ${id}`, `POST ${path} request`]);
  });

  test('of the same member while the finished deck is read does not ask for the job again', async () => {
    const signIns = mockSignIns;

    mockRequest.mockImplementation((config: AxiosRequestConfig) => {
      if (config.url?.endsWith('/status') && mockSignIns === signIns) renew();
      return Promise.resolve(route(config));
    });
    await expect(createGenerationRunner()({ ...input, task: 'slides', requestId: 'request' })).resolves.toMatchObject({ deck: { id }, status });
    expect(sent().filter((call) => call.startsWith('POST'))).toEqual(['POST generate request']);
    expect(pendingSlides(scope)).toBeUndefined();
  });

  test('of the same member does not end the following of a job after a reload', async () => {
    during('slides', renew);
    const result = expect(resumeSlideGeneration(scope, pendingSlides(scope, id)!, new AbortController().signal, jest.fn())).resolves.toMatchObject({ deck: { id }, status });

    await jest.advanceTimersByTimeAsync(1000);
    await result;
    expect(sent().some((call) => call.startsWith('POST'))).toBe(false);
    expect(sent().filter((call) => call === 'GET scene')).toHaveLength(1);
    expect(pendingSlides(scope)).toBeUndefined();
  });

  test('does not hide a failure of the job or start another one', async () => {
    during('slides', renew);
    end = { ...job, state: 'failed', errorReason: 'INVALID_MODEL_OUTPUT' };
    const result = expect(createGenerationRunner()({ ...input, task: 'slides' })).rejects.toMatchObject({ code: 'INVALID_MODEL_OUTPUT' });

    await jest.advanceTimersByTimeAsync(1000);
    await result;
    expect(new Set(sent().filter((call) => call.startsWith('POST'))).size).toBe(1);
  });

  test.each([
    ['of the same member leaves Cancel working', 'slide-owner', 1],
    ['of another member does not cancel the job', 'other-user', 0],
  ])('%s', async (_, actor, cancels) => {
    const click = new AbortController();

    during('slides', () => undefined);
    const result = expect(createGenerationRunner()({ ...input, task: 'slides', requestId: 'request' }, click.signal)).rejects.toMatchObject({ name: 'AbortError' });

    await jest.advanceTimersByTimeAsync(500);
    renew();
    mockActor = actor;
    click.abort();
    await result;
    expect(sent().filter((call) => call === `DELETE ${id}`)).toHaveLength(cancels);
  });

  test('of another member ends the request without another call', async () => {
    during('slides', () => { renew(); mockActor = 'other-user'; });
    const result = expect(createGenerationRunner()({ ...input, task: 'slides', requestId: 'request' })).rejects.toMatchObject({ name: 'AbortError' });

    await jest.advanceTimersByTimeAsync(1000);
    await result;
    expect(sent()).toEqual(['POST generate request', `GET ${id}`]);
  });

  test('of another member, who cannot see the job, does not forget it', async () => {
    const observer = new AbortController();

    mockRequest.mockResolvedValueOnce(response(live));
    await expect(createGenerationRunner()({ ...input, task: 'slides' }, observer.signal, () => observer.abort(DETACH_GENERATION_OBSERVER))).rejects.toMatchObject({ name: 'AbortError' });
    const pending = pendingSlides(scope)!;
    const saved = { ...sessionStorage };

    mockRequest.mockImplementation(() => {
      renew();
      mockActor = 'other-user';
      return Promise.reject({ isAxiosError: true, response: { status: 404, data: { code: 1026, reason: 'RESOURCE_NOT_FOUND' } } });
    });
    await expect(resumeSlideGeneration(scope, pending, new AbortController().signal, jest.fn())).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    expect({ ...sessionStorage }).toEqual(saved);
  });
});

test('valid scalar semantic metadata does not crash the server source projection', () => {
  const snapshot = sourceToSnapshot({ ...source, blocks: [{ ...source.blocks[0], semantic: null }] });

  expect(snapshot.blocks[0].text).toBe('Evidence');
  expect(snapshot.serverSource?.blocks[0].semantic).toBeNull();
});


test('native row_properties semantic arrays retain canonical IDs, zero, false and missing values', () => {
  const snapshot = sourceToSnapshot({ ...source, blocks: [{ id: `properties:${scope.pageId}`, pageId: scope.pageId, kind: 'row_properties', text: '', children: [], sourceIds: ['property:zero', 'property:no', 'property:unknown'], semantic: [
    { fieldId: 'budget', name: 'Budget', sourceId: 'property:zero', value: { type: 'number', value: 0, unit: 'USD' } },
    { fieldId: 'done', name: 'Done', sourceId: 'property:no', value: { type: 'boolean', value: false } },
    { fieldId: 'cost', name: 'Cost', sourceId: 'property:unknown', value: { type: 'unknown' } },
  ] }] });

  expect(snapshot.properties).toEqual([
    { id: 'property:zero', name: 'Budget', type: 'number', value: 0 },
    { id: 'property:no', name: 'Done', type: 'boolean', value: false },
    { id: 'property:unknown', name: 'Cost', type: 'unknown', value: null },
  ]);
  expect(snapshot.blocks).toEqual([]);
});


test('Open reads the saved artifact without assessment, generation or job polling', async () => {
  mockRequest.mockImplementation((config: AxiosRequestConfig) => config.url?.endsWith('/reusable') ? response(job) : route(config));
  const result = await openReusableGeneration({ scope, task: 'slides', source: sourceToSnapshot(source), options });

  expect(result.artifact.id).toBe(id);
  expect(mockRequest.mock.calls.map(([config]) => config.url)).toEqual(expect.arrayContaining([
    expect.stringContaining('/reusable'), expect.stringContaining('/artifacts/'), expect.stringContaining('/status'),
  ]));
  expect(mockRequest.mock.calls.some(([config]) => /\/(generate|slides\/assess|jobs)(\/|$)/.test(config.url))).toBe(false);
});

test('a stale Open never silently generates a new paid result', async () => {
  mockRequest.mockImplementation(() => response(null));
  await expect(openReusableGeneration({ scope, task: 'mindmap', source: sourceToSnapshot(source), options }))
    .rejects.toMatchObject({ code: 'SOURCE_REVISION_CONFLICT' });
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(mockRequest.mock.calls[0][0].url).toContain('/reusable');
});

test.each<[string, keyof typeof PRESENTATION_MESSAGES, () => unknown]>([
  ['a saved item without slides', 'fileInvalid', () => {
    mockRequest.mockImplementation((config: AxiosRequestConfig) => config.url?.endsWith('/scene') ? response(scene) : response({ ...artifact, content: {} }));
    return loadSavedDeck(scope, id);
  }],
  ['a saved result that no longer matches', 'resultOutdated', () => {
    mockRequest.mockResolvedValue(response(null));
    return openReusableGeneration({ scope, task: 'slides', source: sourceToSnapshot(source), options });
  }],
  ['a finished job without a result', 'slidesFailed', () => {
    mockRequest.mockResolvedValue(response({ ...job, artifactId: null }));
    return openReusableGeneration({ scope, task: 'slides', source: sourceToSnapshot(source), options });
  }],
  ['a submission that never became a job', 'slidesFailed', () =>
    resumeSlideGeneration(scope, { stage: 'submitting', receipt: Promise.resolve({ savedAt: 0 }) }, new AbortController().signal, jest.fn())],
  ['a template that Cloud does not have', 'templateInvalid', () => reviewPresentationStyle(scope, themeToStyle(theme))],
  ['a template that nobody has reviewed', 'templateNotReviewed', () => styleReference({ ...themeToStyle(theme), requiresReview: true })],
])('the reader gets a sentence for %s', async (_failure, message, run) => {
  await expect((async () => run())()).rejects.toThrow(PRESENTATION_MESSAGES[message]);
});


test('template analysis forwards only the stored identity/version and retains the result for review', async () => {
  const analysis = { name: 'Ocean', description: 'Teal and spacious.', guidelines: 'Use clear headings.' };

  mockRequest.mockResolvedValueOnce(response({ style: reviewed, requiresReview: true, warnings: [] }));
  const candidate = await importPresentationTemplate(scope, new File(['zip'], 'brand.pptx'));

  mockRequest.mockResolvedValueOnce(response({ ...artifact, origin: 'template', content: { ...reviewed, reference: { id, version: 2 }, analysis } }));
  const analyzed = await analyzePresentationTemplate(scope, candidate);

  expect(mockRequest.mock.calls[1][0]).toMatchObject({ method: 'POST', url: `/api/presentation/${scope.workspaceId}/styles/${id}/analyze`, data: { expectedVersion: 1 } });
  expect(analyzed).toMatchObject({ requiresReview: true, serverVersion: 2, serverStyle: { analysis } });
});

it.each(['reason', 'message'])('explains a temporary AI allowance failure from the %s field', async (field) => {
  const instance = i18next.createInstance();

  await instance.init({ lng: 'ko-KR', resources: { 'ko-KR': { translation: ko } } });
  const translate = jest.spyOn(i18next, 't').mockImplementation(instance.t.bind(instance));

  try {
    mockRequest.mockResolvedValueOnce({
      status: 200,
      data: { code: 503, [field]: 'AI_ACCOUNTING_UNAVAILABLE', retryable: true },
    });
    await expect(client.getPresentationStatus(scope)).rejects.toMatchObject({
      message: ko.presentationErrors.accountingUnavailable,
      code: 'AI_ACCOUNTING_UNAVAILABLE',
      retryable: true,
    });
  } finally {
    translate.mockRestore();
  }
});

function progressResponse(...chunks: string[]) {
  return {
    status: 200,
    headers: { 'content-type': 'text/event-stream; charset=utf-8' },
    data: new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
        controller.close();
      },
    }),
  };
}

const live: JobStatus = { ...job, state: 'queued', progressStream: true, artifactId: null, resultVersion: null, committedUnits: 0 };
const frame = (stage: string, jobId = id) => `data: ${JSON.stringify({ id: jobId, stage })}\r\n\r\n`;

test('a split stream displays real stages and opens only the authorized job result', async () => {
  const updates: string[] = [];
  const first = frame('writing');

  mockRequest.mockResolvedValueOnce(progressResponse(
    first.slice(0, 9), first.slice(9, -1), '\n: keep-alive\n\n' + frame('retrying') + frame('resuming'),
    frame('correcting') + frame('reviewing') + frame('comparing') + frame('validating') + frame('done')
  )).mockResolvedValueOnce(response(job));

  await expect(waitForJob(scope, live, undefined, (event) => updates.push(event.progressStage ?? event.state))).resolves.toEqual(job);
  expect(updates).toEqual(['queued', 'writing', 'retrying', 'resuming', 'correcting', 'reviewing', 'comparing', 'validating', 'succeeded']);
  expect(mockRequest.mock.calls.map(([config]) => config.url)).toEqual([
    `/api/presentation/${scope.workspaceId}/jobs/${id}/events`,
    `/api/presentation/${scope.workspaceId}/jobs/${id}`,
  ]);
  expect(mockRequest.mock.calls[0][0]).toMatchObject({ adapter: 'fetch', responseType: 'stream', skipTransportRetry: true });
});

test.each([frame('writing', 'different'), frame('unknown'), 'data: broken\n\n', 'x'.repeat(5000), ''])(
  'a malformed, unrelated or disconnected stream falls back to a read of the same job %#', async (chunk) => {
    const updates: string[] = [];

    mockRequest.mockResolvedValueOnce(progressResponse(chunk)).mockResolvedValueOnce(response(job));
    await waitForJob(scope, live, undefined, (event) => updates.push(event.progressStage ?? event.state));
    expect(updates).toEqual(['queued', 'succeeded']);
    expect(mockRequest).toHaveBeenCalledTimes(2);
    expect(mockRequest.mock.calls[1][0].url).toBe(`/api/presentation/${scope.workspaceId}/jobs/${id}`);
  }
);

test('a stalled stream closes and resumes through status without canceling the worker', async () => {
  jest.useFakeTimers();
  try {
    const cancel = jest.fn();

    mockRequest.mockResolvedValueOnce({ ...progressResponse(), data: new ReadableStream({ cancel }) })
      .mockResolvedValueOnce(response(job));
    const result = waitForJob(scope, live);

    await jest.advanceTimersByTimeAsync(25000);
    await expect(result).resolves.toEqual(job);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(mockRequest.mock.calls.every(([config]) => !config.method || config.method === 'GET')).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});

/** A healthy stream: one stage, then keep-alives until the server ends it after five minutes. */
function lastingResponse(stage: string) {
  return {
    ...progressResponse(),
    data: new ReadableStream({
      start(controller) {
        const send = (text: string) => controller.enqueue(new TextEncoder().encode(text));
        const heartbeat = setInterval(() => send(': keep-alive\n\n'), 10_000);

        send(frame(stage));
        setTimeout(() => { clearInterval(heartbeat); controller.close(); }, 300_000);
      },
    }),
  };
}

test('a stream that ended at the server limit is opened again, so the real stage stays visible', async () => {
  jest.useFakeTimers();
  try {
    const updates: string[] = [];

    mockRequest.mockResolvedValueOnce(lastingResponse('writing'))
      .mockResolvedValueOnce(response({ ...live, state: 'running' }))
      .mockResolvedValueOnce(lastingResponse('correcting'))
      .mockResolvedValueOnce(response(job));
    const finished = expect(waitForJob(scope, live, undefined, (event) => updates.push(event.progressStage ?? event.state))).resolves.toEqual(job);

    await jest.advanceTimersByTimeAsync(601_000);
    await finished;
    expect(updates).toEqual(['queued', 'writing', 'writing', 'correcting', 'succeeded']);
    expect(mockRequest.mock.calls.map(([config]) => config.url.split('/').pop())).toEqual(['events', id, 'events', id]);
  } finally {
    jest.useRealTimers();
  }
});

test('a status error after a long stream delays reconnecting until Retry-After', async () => {
  jest.useFakeTimers();
  try {
    mockRequest.mockResolvedValueOnce(lastingResponse('writing'))
      .mockRejectedValueOnce({ isAxiosError: true, response: { status: 429, headers: { 'retry-after': '8' } } })
      .mockResolvedValue(response(job));
    const finished = waitForJob(scope, live);

    await jest.advanceTimersByTimeAsync(307_999);
    expect(mockRequest).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1);
    await expect(finished).resolves.toEqual(job);
    expect(mockRequest.mock.calls.map(([config]) => config.url.split('/').pop())).toEqual(['events', id, id]);
  } finally {
    jest.useRealTimers();
  }
});

test('a stream that ends early is not opened again while the job is polled', async () => {
  jest.useFakeTimers();
  try {
    mockRequest.mockResolvedValueOnce(progressResponse(frame('writing')))
      .mockResolvedValueOnce(response({ ...live, state: 'running' }))
      .mockResolvedValueOnce(response(job));
    const finished = expect(waitForJob(scope, live)).resolves.toEqual(job);

    await jest.advanceTimersByTimeAsync(5000);
    await finished;
    expect(mockRequest.mock.calls.map(([config]) => config.url.split('/').pop())).toEqual(['events', id, id]);
  } finally {
    jest.useRealTimers();
  }
});

test('cancel during a stream stops reading and cancels the original job once', async () => {
  const controller = new AbortController();

  mockRequest.mockResolvedValueOnce(progressResponse(frame('writing'), frame('reviewing')))
    .mockResolvedValueOnce(response({ ...job, state: 'canceled' }));
  await expect(waitForJob(scope, live, controller.signal, (event) => {
    if (event.progressStage === 'writing') controller.abort();
  })).rejects.toMatchObject({ name: 'AbortError' });
  expect(mockRequest.mock.calls.map(([config]) => config.method)).toEqual(['GET', 'DELETE']);
});

test('a session change during streaming cannot open or cancel another session’s job', async () => {
  mockRequest.mockResolvedValueOnce(progressResponse(frame('writing'), frame('done')));
  await expect(waitForJob(scope, live, undefined, (event) => {
    if (event.progressStage === 'writing') mockSessionCurrent = false;
  })).rejects.toMatchObject({ name: 'AbortError' });
  expect(mockRequest).toHaveBeenCalledTimes(1);
});

test('busy admission honors Retry-After and stops retries when the user cancels', async () => {
  jest.useFakeTimers();
  try {
    const controller = new AbortController();

    mockRequest.mockRejectedValue({ isAxiosError: true, response: {
      status: 429, headers: { 'retry-after': '3' }, data: { reason: 'AI_ACCOUNTING_BUSY', retryable: true },
    } });
    const result = createGenerationRunner()({ scope, task: 'slides', source: sourceToSnapshot(source), options }, controller.signal);

    await jest.advanceTimersByTimeAsync(2999);
    expect(mockRequest).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(mockRequest).toHaveBeenCalledTimes(2);
    expect(mockRequest.mock.calls[0][0].data).toEqual(mockRequest.mock.calls[1][0].data);
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    await jest.advanceTimersByTimeAsync(3000);
    expect(mockRequest).toHaveBeenCalledTimes(2);
  } finally {
    jest.useRealTimers();
  }
});

test('a non-retryable provider failure or quota denial never submits another job', async () => {
  for (const [statusCode, reason] of [[502, 'AI_PROVIDER_QUOTA_EXHAUSTED'], [402, 'SLIDE_GENERATION_LIMIT']] as const) {
    mockRequest.mockReset().mockRejectedValue({ isAxiosError: true, response: { status: statusCode, data: { reason, retryable: false } } });
    await expect(createGenerationRunner()({ scope, task: 'slides', source: sourceToSnapshot(source), options }))
      .rejects.toMatchObject({ code: reason });
    expect(mockRequest).toHaveBeenCalledTimes(1);
  }
});

test.each(['running', 'succeeded', 'failed'] as const)('reopening a detached %s slide job uses its status and never resubmits', async (state) => {
  const controller = new AbortController();
  const input = { scope, task: 'slides' as const, source: sourceToSnapshot(source), options: { ...options, instructions: 'Private brief' } };
  const stages: string[] = [];
  let reads = 0;

  mockRequest.mockImplementation(async (config: AxiosRequestConfig) => {
    if (config.url?.endsWith('/generate')) return response(live);
    if (config.url?.endsWith('/events')) return progressResponse(frame(reads ? 'correcting' : 'writing'), frame('done'));
    if (config.url?.endsWith('/decks')) {
      expect(config.params.pageId).toBe(scope.pageId);
      return response({ items: [artifact] });
    }

    if (config.url?.endsWith(`/jobs/${id}`)) {
      if (state === 'failed') return response({ ...live, state, errorReason: 'SLIDE_EVIDENCE_MISSING' });
      if (reads++ === 0 && state === 'running') return response({ ...live, state });
      return response(job);
    }

    return route(config);
  });

  await expect(createGenerationRunner()(input, controller.signal, (event) => {
    if (event.progressStage === 'writing') controller.abort(DETACH_GENERATION_OBSERVER);
  })).rejects.toMatchObject({ name: 'AbortError' });

  expect(JSON.stringify({ ...sessionStorage })).not.toContain('native-page-revision');
  expect(JSON.stringify({ ...sessionStorage })).not.toContain(input.options.instructions);
  expect(pendingSlides(scope)?.setupHash).toBe(slideSetupHash(uiOptions(serverOptions(input.options))));
  expect(pendingSlides({ ...scope, pageId: 'different' })).toBeUndefined();
  expect(pendingSlides({ ...scope, workspaceId: 'different' })).toBeUndefined();
  mockActor = 'other-user';
  expect(pendingSlides(scope)).toBeUndefined();
  mockActor = 'slide-owner';

  expect(pendingSlides(scope)?.stage).toBe('checking');
  const resumed = resumeSlideGeneration(scope, pendingSlides(scope)!, new AbortController().signal,
    (event) => stages.push(event.progressStage ?? event.state));

  if (state === 'failed') {
    await expect(resumed).rejects.toMatchObject({ code: 'SLIDE_EVIDENCE_MISSING' });
    expect(stages).toEqual(['failed']);
  } else {
    await expect(resumed).resolves.toMatchObject({ deck: { id, version: 3 }, status });
    expect(stages).toEqual(state === 'running' ? ['running', 'correcting', 'succeeded'] : ['succeeded']);
  }

  expect(pendingSlides(scope)).toBeUndefined();
  expect(mockRequest.mock.calls.filter(([request]) => request.method === 'DELETE')).toHaveLength(0);
  expect(mockRequest.mock.calls.filter(([request]) => request.url.endsWith('/generate'))).toHaveLength(1);
  expect(Object.keys(sessionStorage).filter((key) => key.startsWith('appflowy.presentation.'))).toHaveLength(0);
});

test('a fresh tab follows the server job and restores a visible panel only once', async () => {
  expect(pendingSlides(scope)).toBeUndefined();
  const pending = pendingSlides(scope, live.id)!;

  expect((await pendingSlides(scope, 'other-tab')?.receipt)?.jobId).toBe(live.id);
  expect(restoreGenerationPanel(scope, 'slides')).toBe(false);
  markGenerationPanelForReload(scope, 'slides');
  expect(restoreGenerationPanel({ ...scope, pageId: 'different' }, 'slides')).toBe(false);
  expect(restoreGenerationPanel(scope, 'slides')).toBe(true);
  expect(restoreGenerationPanel(scope, 'slides')).toBe(false);
  mockRequest.mockResolvedValueOnce(response({ ...live, state: 'failed', errorReason: 'INVALID_MODEL_OUTPUT' }));
  await expect(resumeSlideGeneration(scope, pending, new AbortController().signal, jest.fn()))
    .rejects.toMatchObject({ code: 'INVALID_MODEL_OUTPUT' });
  expect(mockRequest.mock.calls.map(([request]) => request.method ?? 'GET')).toEqual(['GET']);
  expect(mockRequest.mock.calls[0][0].url).toContain('/jobs/' + live.id);
  expect(pendingSlides(scope)).toBeUndefined();
});

test.each(['submitting', 'queued'])('explicit cancel while %s after reopening stops the original job', async (stage) => {
  let accept!: () => void;
  const admission = new Promise((resolve) => { accept = () => resolve(response(live)); });
  const original = new AbortController();
  const resumed = new AbortController();

  mockRequest.mockReturnValueOnce(admission)
    .mockResolvedValueOnce(response(live))
    .mockResolvedValueOnce(response({ ...live, state: 'canceled' }));
  const first = createGenerationRunner()({ scope, task: 'slides', source: sourceToSnapshot(source), options }, original.signal);
  const detached = expect(first).rejects.toMatchObject({ name: 'AbortError' });

  original.abort(DETACH_GENERATION_OBSERVER);
  expect(pendingSlides(scope)?.stage).toBe('submitting');
  const second = resumeSlideGeneration(scope, pendingSlides(scope)!, resumed.signal, (event) => {
    if (event.state === stage) resumed.abort();
  });

  if (stage === 'submitting') resumed.abort();
  accept();
  await detached;
  await expect(second).rejects.toMatchObject({ name: 'AbortError' });
  expect(mockRequest.mock.calls.map(([request]) => request.method ?? 'GET')).toEqual(['POST', 'GET', 'DELETE']);
  expect(pendingSlides(scope)).toBeUndefined();
});

test('lost admission survives a transient read and slow acceptance using only the original request', async () => {
  jest.useFakeTimers();
  try {
    mockRequest.mockRejectedValueOnce({ isAxiosError: true, response: { status: 503, data: {} } });
    for (let index = 0; index < 4; index++) mockRequest.mockResolvedValueOnce(response({ ...status, slideJobId: null }));
    mockRequest.mockResolvedValueOnce(response({ ...status, slideJobId: live.id }))
      .mockResolvedValueOnce(response({ ...live, state: 'failed', errorReason: 'INVALID_MODEL_OUTPUT' }));
    const pending = { stage: 'checking' as const, receipt: Promise.resolve({ requestId: 'original', savedAt: Date.now() }) };
    const resumed = resumeSlideGeneration(scope, pending, new AbortController().signal, jest.fn());
    const result = expect(resumed).rejects.toMatchObject({ code: 'INVALID_MODEL_OUTPUT' });

    await jest.advanceTimersByTimeAsync(35000);
    await result;
    expect(mockRequest.mock.calls).toHaveLength(7);
    for (const [config] of mockRequest.mock.calls.slice(0, 6)) {
      expect(config.method ?? 'GET').toBe('GET');
      expect(config.params).toEqual({ sourcePageId: scope.pageId, slideRequestId: 'original' });
    }
    expect(pendingSlides(scope)).toBeUndefined();
  } finally {
    jest.useRealTimers();
  }
});

test('a transient first status read after reopening retries the same GET without creating another deck', async () => {
  const observer = new AbortController();
  const input = { scope, task: 'slides' as const, source: sourceToSnapshot(source), options };

  mockRequest.mockResolvedValueOnce(response(live))
    .mockRejectedValueOnce({ isAxiosError: true, response: { status: 503, data: {} } })
    .mockResolvedValueOnce(response({ ...live, state: 'failed', errorReason: 'INVALID_MODEL_OUTPUT' }));
  await expect(createGenerationRunner()(input, observer.signal, () => observer.abort(DETACH_GENERATION_OBSERVER)))
    .rejects.toMatchObject({ name: 'AbortError' });

  await expect(resumeSlideGeneration(scope, pendingSlides(scope)!, new AbortController().signal, jest.fn()))
    .rejects.toMatchObject({ code: 'INVALID_MODEL_OUTPUT' });
  expect(mockRequest.mock.calls.map(([request]) => request.method ?? 'GET')).toEqual(['POST', 'GET', 'GET']);
  expect(mockRequest.mock.calls[1][0].url).toBe(mockRequest.mock.calls[2][0].url);
  expect(pendingSlides(scope)).toBeUndefined();
});

describe('mind map job recovery', () => {
  const input = { scope, task: 'mindmap' as const, source: sourceToSnapshot(source), options };
  const active = { ...live, kind: 'mindmap' };
  const completed = { ...job, kind: 'mindmap' };
  const map = {
    ...artifact, content: { nodes: [{ id: 'root', label: 'Visible rows' }], warnings: [] },
    options: serverOptions(options), mapContentRevisions: [
      ...source.dependencyRevisions, { kind: 'database_row', id: 'visible', revision: 'row-3' },
    ],
  };
  const methods = () => mockRequest.mock.calls.map(([request]) => request.method ?? 'GET');

  test('the filtered embedded grid stays on the server side of the generation request', () => {
    const view = databaseSource.databaseViews[0];
    const filtered = {
      ...databaseSource,
      databaseViews: [{ ...view, filters: [{ fieldId: 'field-id', greaterThan: 80 }], coverage: { ...view.coverage, total: 2 } }],
    };
    const body = generationRequest({ ...input, source: sourceToSnapshot(filtered) }, id);

    expect(body.sources).toEqual([{ pageId: 'page', expectedRevision: 'native' }]);
    expect(JSON.stringify(body)).not.toMatch(/greaterThan|v4 Hard examples|field-id|row-id/);
  });

  test('detaching from the stream preserves only this owner’s page job and opens the latest style edit', async () => {
    const observer = new AbortController();
    const styled = { ...map, version: 4, origin: 'manual', mapStyle: { structure: 'two-sided', branchLine: 'curved' } };

    mockRequest.mockImplementation(async (config: AxiosRequestConfig) => {
      if (config.url?.endsWith('/generate')) return response(active);
      if (config.url?.endsWith('/events')) return progressResponse(frame('writing'), frame('done'));
      if (config.url?.endsWith('/jobs/' + id)) return response(completed);
      if (config.url?.endsWith('/map')) {
        expect(config.params.pageId).toBe(scope.pageId);
        return response({ items: [styled] });
      }

      if (config.url?.endsWith('/artifacts/' + id)) {
        expect([1, 4]).toContain(config.params.version);
        return response(config.params.version === 1 ? { ...map, version: 1 } : styled);
      }

      return route(config);
    });

    await expect(createGenerationRunner()(input, observer.signal, (event) => {
      if (event.progressStage === 'writing') observer.abort(DETACH_GENERATION_OBSERVER);
    })).rejects.toMatchObject({ name: 'AbortError' });

    expect(methods()).toEqual(['POST', 'GET']);
    const request = mockRequest.mock.calls[0][0];

    expect(request).toMatchObject({ skipTransportRetry: true, data: { task: 'mindmap' } });
    expect(generationLookup(scope, 'mindmap')).toEqual({ sourcePageId: scope.pageId, mindmapRequestId: request.data.requestId });
    expect(pendingSlides(scope)).toBeUndefined();
    expect(pendingMap({ ...scope, pageId: 'other-page' })).toBeUndefined();
    expect(pendingMap({ ...scope, workspaceId: 'other-workspace' })).toBeUndefined();
    mockActor = 'other-user';
    expect(pendingMap(scope)).toBeUndefined();
    mockActor = 'slide-owner';
    markGenerationPanelForReload(scope, 'mindmap');
    expect(restoreGenerationPanel(scope, 'slides')).toBe(false);
    expect(restoreGenerationPanel(scope, 'mindmap')).toBe(true);
    expect(restoreGenerationPanel(scope, 'mindmap')).toBe(false);
    await expect(resumeMapGeneration(scope, pendingMap(scope, 'other-tab')!, new AbortController().signal, jest.fn()))
      .resolves.toEqual({ artifact: styled, status });
    expect(methods().slice(1).every((method) => method === 'GET')).toBe(true);
    expect(sessionStorage.length).toBe(0);
  });

  test('a wrong-kind POST response never becomes a map receipt', async () => {
    mockRequest.mockResolvedValueOnce(response(live));
    await expect(createGenerationRunner()(input)).rejects.toMatchObject({ code: 'INVALID_JOB_RESULT' });
    expect(methods()).toEqual(['POST']);
    expect(pendingMap(scope)).toBeUndefined();
  });

  test.each([['ID', { ...active, id: 'another-job' }], ['kind', live]])(
    'a progress read that changes the job %s cannot redirect a poll or Cancel', async (_, invalid) => {
      const observer = new AbortController();

      mockRequest.mockResolvedValueOnce(response(active)).mockResolvedValueOnce(progressResponse(frame('done')))
        .mockResolvedValueOnce(response(invalid));
      await expect(resumeMapGeneration(scope, pendingMap(scope, id)!, observer.signal, (event) => {
        if (event.id !== id || event.kind !== 'mindmap') observer.abort();
      })).rejects.toMatchObject({ code: 'INVALID_JOB_RESULT' });
      expect(methods()).toEqual(['GET', 'GET', 'GET']);
      expect((await pendingMap(scope)?.receipt)?.jobId).toBe(id);
    }
  );

  test('a mismatched cancellation reply keeps the accepted job recoverable', async () => {
    const observer = new AbortController();

    mockRequest.mockResolvedValueOnce(response(active)).mockResolvedValueOnce(response({ ...active, id: 'different', state: 'canceled' }));
    await expect(resumeMapGeneration(scope, pendingMap(scope, id)!, observer.signal, () => observer.abort()))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(methods()).toEqual(['GET', 'DELETE']);
    expect((await pendingMap(scope)?.receipt)?.jobId).toBe(id);
  });

  test('a lost admission reply recovers a completed map with the exact request and no additional POST', async () => {
    jest.useFakeTimers();
    try {
      mockRequest.mockRejectedValueOnce({ isAxiosError: true })
        .mockResolvedValueOnce(response({ ...status, slideJobId: 'unrelated', mindmapJobId: null }))
        .mockResolvedValueOnce(response({ ...status, slideJobId: null, mindmapJobId: id }))
        .mockResolvedValueOnce(response(completed))
        .mockResolvedValueOnce(response({ items: [map] }))
        .mockResolvedValueOnce(response(map))
        .mockResolvedValueOnce(response(status));
      await expect(createGenerationRunner()(input)).rejects.toMatchObject({ code: 'TRANSPORT_ERROR' });
      const follow = resumeMapGeneration(scope, pendingMap(scope)!, new AbortController().signal, jest.fn());

      await jest.advanceTimersByTimeAsync(3000);
      await expect(follow).resolves.toEqual({ artifact: map, status });
      const lookup = { sourcePageId: scope.pageId, mindmapRequestId: mockRequest.mock.calls[0][0].data.requestId };

      expect(mockRequest.mock.calls.slice(1, 3).map(([request]) => request.params)).toEqual([lookup, lookup]);
      expect(mockRequest.mock.calls[3][0].url).toContain('/jobs/' + id);
      expect(mockRequest.mock.calls[5][0].params).toEqual({ version: 3 });
      expect(methods().slice(1).every((method) => method === 'GET')).toBe(true);
      expect(sessionStorage.length).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  test('an exact lookup that never finds a job stops without resubmitting and leaves the retry key intact', async () => {
    jest.useFakeTimers();
    try {
      mockRequest.mockRejectedValueOnce({ isAxiosError: true }).mockResolvedValue(response({ ...status, mindmapJobId: null }));
      const runner = createGenerationRunner();

      await expect(runner(input)).rejects.toMatchObject({ code: 'TRANSPORT_ERROR' });
      const result = expect(resumeMapGeneration(scope, pendingMap(scope)!, new AbortController().signal, jest.fn()))
        .rejects.toMatchObject({ code: 'JOB_NOT_FOUND' });

      await jest.advanceTimersByTimeAsync(90000);
      await result;
      expect(methods().slice(1)).toEqual(Array(11).fill('GET'));
      expect(pendingMap(scope)).toBeUndefined();
      const requestId = mockRequest.mock.calls[0][0].data.requestId;

      mockRequest.mockReset().mockResolvedValueOnce(response(completed)).mockResolvedValueOnce(response(map)).mockResolvedValueOnce(response(status));
      await runner(input);
      expect(mockRequest.mock.calls[0][0].data.requestId).toEqual(requestId);
    } finally {
      jest.useRealTimers();
    }
  });

  test('a legacy server without the lookup field returns to the same idempotent retry', async () => {
    jest.useFakeTimers();
    try {
      mockRequest.mockRejectedValueOnce({ isAxiosError: true }).mockResolvedValueOnce(response(status))
        .mockResolvedValueOnce(response(completed)).mockResolvedValueOnce(response(map)).mockResolvedValueOnce(response(status));
      await expect(createGenerationRunner()(input)).rejects.toMatchObject({ code: 'TRANSPORT_ERROR' });
      const result = expect(resumeMapGeneration(scope, pendingMap(scope)!, new AbortController().signal, jest.fn()))
        .rejects.toMatchObject({ code: 'JOB_NOT_FOUND' });

      await jest.advanceTimersByTimeAsync(1000);
      await result;
      expect(pendingMap(scope)).toBeUndefined();
      await expect(createGenerationRunner()(input)).resolves.toMatchObject({ artifact: map });
      expect(mockRequest.mock.calls[2][0].data.requestId).toEqual(mockRequest.mock.calls[0][0].data.requestId);
    } finally {
      jest.useRealTimers();
    }
  });

  test('Cancel during an in-flight submission after reopen stops that job exactly once', async () => {
    let accept!: () => void;
    const admission = new Promise((resolve) => { accept = () => resolve(response(active)); });
    const original = new AbortController();
    const next = new AbortController();

    mockRequest.mockReturnValueOnce(admission).mockResolvedValueOnce(response(active))
      .mockResolvedValueOnce(response({ ...active, state: 'canceled' }));
    const detached = expect(createGenerationRunner()(input, original.signal)).rejects.toMatchObject({ name: 'AbortError' });

    original.abort(DETACH_GENERATION_OBSERVER);
    const pending = pendingMap(scope)!;

    expect(pending.stage).toBe('submitting');
    const canceled = expect(resumeMapGeneration(scope, pending, next.signal, jest.fn())).rejects.toMatchObject({ name: 'AbortError' });

    next.abort();
    accept();
    await Promise.all([detached, canceled]);
    expect(methods()).toEqual(['POST', 'GET', 'DELETE']);
    expect(pendingMap(scope)).toBeUndefined();
    expect(sessionStorage.length).toBe(0);
  });

  test.each([['wrong kind', job], ['wrong ID', { ...completed, id: 'other-job' }], ['another page', completed]])(
    'rejects a result with %s without opening any artifact', async (_, result) => {
      mockRequest.mockResolvedValueOnce(response(result)).mockResolvedValueOnce(response({ items: [{ ...map, id: 'other-map' }] }));
      await expect(resumeMapGeneration(scope, pendingMap(scope, id)!, new AbortController().signal, jest.fn()))
        .rejects.toMatchObject({ code: 'INVALID_JOB_RESULT' });
      expect(pendingMap(scope)).toBeUndefined();
      expect(mockRequest.mock.calls.some(([request]) => request.url.includes('/artifacts/'))).toBe(false);
    }
  );
});
