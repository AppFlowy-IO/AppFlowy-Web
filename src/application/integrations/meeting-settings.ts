import { t } from 'i18next';

import { linkMeetingDatabase } from '@/application/integrations/meeting-aggregate';
import { executeAPIRequest, getAxios } from '@/application/services/js-services/http/core';
import { captureTokenSession, isTokenSessionCurrent, type TokenSessionWitness } from '@/application/session/token';
import { determineErrorType, ErrorType } from '@/application/utils/error-utils';
import { createSharedRequest, type SharedRequest, throwIfAborted } from '@/application/utils/shared-request';
import { getCloudBaseURL } from '@/utils/cloud-base-url';
import { isUnsupportedRouteError } from '@/utils/errors';

export type MeetingDestination =
  | { kind: 'privateSpace' }
  | { kind: 'page'; id: string; name: string }
  | { kind: 'database'; id: string; name: string; databaseId: string };

export interface MeetingPreferences {
  speakerLabels: boolean;
  transcriptLanguage: string;
  defaultDestination?: MeetingDestination;
  filingRules: { connectionId: string; seriesId: string; title: string; destination: MeetingDestination }[];
  retention: 'never' | 'afterSummary' | 'days7' | 'days30' | 'days90';
  autoShare: boolean;
}

export interface MeetingSettings {
  revision: string | null;
  preferences: MeetingPreferences;
}

export type MeetingDatabasePolicy =
  | { mode: 'disabled' }
  | { mode: 'database'; view_id: string; database_id: string; required_for_all: boolean };

const settingsPath = (workspaceId: string) => `/api/workspace/${encodeURIComponent(workspaceId)}/settings`;
const privateResponse = { suppressResponseDataLogging: true };
// The shared ETag cache keys GETs by URL, while these reads depend on the
// current account and must reflect policy changes before a note is filed.
const readOptions = { timeout: 15_000, skipResponseCache: true };

// A missing route is a deployment capability, independent of a user's
// preferences. Recheck on reload, and never cache auth or transient failures.
const supportByServer = new Map<string, boolean>();
const supportListeners = new Set<() => void>();

export function isMeetingSettingsUnsupported() {
  return supportByServer.get(getCloudBaseURL()) === false;
}

export function subscribeMeetingSettingsSupport(listener: () => void) {
  supportListeners.add(listener);
  return () => supportListeners.delete(listener);
}

function validDestination(value: MeetingDestination | undefined) {
  if (value?.kind === 'privateSpace') return true;
  if (!value || typeof value.id !== 'string' || !value.id.trim() || typeof value.name !== 'string') return false;

  return (
    value.kind === 'page' ||
    (value.kind === 'database' && typeof value.databaseId === 'string' && !!value.databaseId.trim())
  );
}

// A damaged private rule must never fall through to an optional shared database.
function validateSettings(settings: MeetingSettings) {
  const preferences = settings?.preferences;

  if (
    typeof preferences?.speakerLabels !== 'boolean' ||
    !Array.isArray(preferences.filingRules) ||
    (preferences.defaultDestination !== undefined && !validDestination(preferences.defaultDestination)) ||
    preferences.filingRules.some(
      (rule) =>
        !rule ||
        typeof rule.connectionId !== 'string' ||
        !rule.connectionId.trim() ||
        typeof rule.seriesId !== 'string' ||
        !rule.seriesId.trim() ||
        !validDestination(rule.destination)
    )
  )
    throw new Error('Invalid meeting settings');

  return settings;
}

export async function getMeetingSettings(workspaceId: string, signal?: AbortSignal) {
  const server = getCloudBaseURL();

  if (supportByServer.get(server) === false) return;
  try {
    const settings = await executeAPIRequest<MeetingSettings>(
      () => getAxios()?.get(`${settingsPath(workspaceId)}/meeting-notes`, { ...readOptions, signal }),
      privateResponse
    );

    const wasUnsupported = supportByServer.get(server) === false;

    supportByServer.set(server, true);
    if (wasUnsupported) supportListeners.forEach((listener) => listener());
    return validateSettings(settings);
  } catch (error) {
    // A deployment known to support the route can return a workspace-specific
    // 404. Keep the retry available for that request.
    const supported = supportByServer.get(server);

    if (signal?.aborted || supported || !isUnsupportedRouteError(error)) throw error;
    if (supported === undefined) {
      supportByServer.set(server, false);
      supportListeners.forEach((listener) => listener());
    }
  }
}

// Send the complete snapshot and its original revision. A concurrent update
// from another client must be resolved by reloading, never a blind overwrite.
export function saveMeetingSettings(workspaceId: string, settings: MeetingSettings) {
  return executeAPIRequest<MeetingSettings>(
    () => getAxios()?.put(`${settingsPath(workspaceId)}/meeting-notes`, settings, { timeout: 15_000 }),
    privateResponse
  ).then(validateSettings);
}

function privateMeetingDatabase<T>(workspaceId: string, action: 'open' | 'default', signal: AbortSignal) {
  const path = `/api/workspace/${encodeURIComponent(workspaceId)}/v2/meeting-database/private`;
  const url = action === 'default' ? `${path}/default` : path;

  return executeAPIRequest<T>(
    () =>
      getAxios()?.post(
        url,
        {
          name: t('settings.meetingNotes.privateDatabase'),
          template_name: t('settings.meetingNotes.privateTemplate'),
        },
        { timeout: 45_000, signal }
      ),
    privateResponse
  );
}

type PrivateMeetingDatabase = { database_id: string; view_id: string; container_id: string; space_id: string };

// Only cache the last binding for this login. Grid owns all row data and sync.
// Refused, missing or invalid bindings must never fall back to a previous one.
let lastGrid:
  | {
      session: TokenSessionWitness;
      server: string;
      workspaceId: string;
      binding: PrivateMeetingDatabase;
    }
  | undefined;

const firstOpens = new Map<string, SharedRequest<PrivateMeetingDatabase>>();

// Concurrent surfaces share one request per login. A cached binding cannot
// confirm that a new source was linked, so only manual navigation may use it.
export function initializePrivateMeetingDatabase(workspaceId: string, signal: AbortSignal) {
  const session = captureTokenSession();
  const server = getCloudBaseURL();
  const key = JSON.stringify([server, session.userId, session.generation, workspaceId]);
  let request = firstOpens.get(key);

  if (!request || request.signal.aborted) {
    request = createSharedRequest((sharedSignal) => {
      if (!isTokenSessionCurrent(session) || server !== getCloudBaseURL()) throw new Error('Meeting account changed');
      return openPrivateMeetingDatabase(workspaceId, sharedSignal, false);
    });
    firstOpens.set(key, request);
    const release = () => {
      if (firstOpens.get(key) === request) firstOpens.delete(key);
    };

    void request.promise.then(release, release);
  }

  return request.join(signal);
}

export async function openPrivateMeetingDatabase(workspaceId: string, signal: AbortSignal, allowCached = true) {
  const session = captureTokenSession();
  const server = getCloudBaseURL();
  const current = () => isTokenSessionCurrent(session) && server === getCloudBaseURL();
  const cached = () =>
    lastGrid?.workspaceId === workspaceId && lastGrid.server === server && isTokenSessionCurrent(lastGrid.session)
      ? lastGrid.binding
      : undefined;

  throwIfAborted(signal);
  const offline = allowCached && navigator.onLine === false && cached();

  if (offline) return offline;
  try {
    const binding = await privateMeetingDatabase<PrivateMeetingDatabase>(workspaceId, 'open', signal);

    throwIfAborted(signal);
    if (!current()) throw new Error('Meeting account changed');
    if (
      ![binding?.database_id, binding?.view_id, binding?.container_id, binding?.space_id].every(
        (id) => typeof id === 'string' && id.trim().length
      )
    )
      throw new Error('Invalid private meeting database');
    await linkMeetingDatabase(workspaceId, binding.database_id, binding.view_id);
    throwIfAborted(signal);
    if (!current()) throw new Error('Meeting account changed');
    if (session.userId) lastGrid = { session, server, workspaceId, binding };
    return binding;
  } catch (error) {
    throwIfAborted(signal);
    const previous = current() && cached();

    if (previous && determineErrorType(error).type === ErrorType.NetworkError) {
      if (allowCached) return previous;
      throw error;
    }

    if (previous) lastGrid = undefined;
    throw error;
  }
}

// Only an explicit settings visit or a first filing may set a default.
// A null binding is also success: another device selected a destination first.
export async function ensureDefaultMeetingDatabase(workspaceId: string, signal: AbortSignal) {
  const session = captureTokenSession();
  const server = getCloudBaseURL();

  throwIfAborted(signal);
  const response = await privateMeetingDatabase<{ database: { database_id: string; view_id: string } | null }>(
    workspaceId,
    'default',
    signal
  );

  throwIfAborted(signal);
  if (!isTokenSessionCurrent(session) || server !== getCloudBaseURL()) throw new Error('Meeting account changed');
  const binding = response?.database;

  if (binding === null) return;
  if (![binding?.database_id, binding?.view_id].every((id) => typeof id === 'string' && id.trim())) {
    throw new Error('Invalid meeting database response');
  }

  await linkMeetingDatabase(workspaceId, binding.database_id, binding.view_id);
  throwIfAborted(signal);
  if (!isTokenSessionCurrent(session) || server !== getCloudBaseURL()) throw new Error('Meeting account changed');
}

export async function getMeetingPolicy(workspaceId: string, signal?: AbortSignal) {
  const settings = await executeAPIRequest<{ meeting_database?: MeetingDatabasePolicy }>(
    () => getAxios()?.get(settingsPath(workspaceId), { ...readOptions, signal }),
    privateResponse
  );

  return parsePolicy(settings);
}

export async function saveMeetingPolicy(workspaceId: string, policy: MeetingDatabasePolicy) {
  const saved = await executeAPIRequest<{ meeting_database?: MeetingDatabasePolicy }>(
    () => getAxios()?.post(settingsPath(workspaceId), { meeting_database: policy }, { timeout: 15_000 }),
    privateResponse
  );
  const result = parsePolicy(saved);

  if (!result) throw new Error('Workspace meeting policy is unsupported');
  return result;
}

function parsePolicy(settings: { meeting_database?: MeetingDatabasePolicy }) {
  // Older servers return workspace settings with ai_model and no meeting
  // policy. A malformed policy must never relax a required filing rule.
  if (!settings || typeof settings !== 'object') throw new Error('Invalid workspace meeting policy');
  if (!('meeting_database' in settings) && 'ai_model' in settings && typeof settings.ai_model === 'string') {
    return undefined;
  }

  const policy = settings.meeting_database;

  if (policy?.mode === 'disabled') return policy;
  if (
    policy?.mode === 'database' &&
    typeof policy.view_id === 'string' &&
    policy.view_id.trim() &&
    typeof policy.database_id === 'string' &&
    policy.database_id.trim() &&
    typeof policy.required_for_all === 'boolean'
  ) {
    return policy;
  }

  throw new Error('Invalid workspace meeting policy');
}
