import dayjs from 'dayjs';
import isEqual from 'lodash-es/isEqual';
import * as Y from 'yjs';

import { captureAtomicCreationOwner, type AtomicCreationOwner } from '@/application/atomic-creation/owner';
import { captureDatabaseStorageFence, matchesDatabaseStorageFence } from '@/application/db';
import { readCollabStates } from '@/application/services/js-services/http/collab-api';
import { templateScheduleRequest } from '@/application/services/js-services/http/template-schedule-api';
import { Types, YDatabase, YDoc, YjsDatabaseKey } from '@/application/types';
import { isUnsupportedRouteError } from '@/utils/errors';

import { LegacyTemplateSnapshots } from '../creation/legacy-template-snapshots';
import { detachedDocument, parseArchive } from '../creation/row-template-graph-data';
import { TemplateSources } from '../creation/row-template-graph-sources';
import {
  ORIGINAL_DATABASE_RESTORE_ID,
  readPersistedDatabaseSource,
  waitForDatabaseViewSource,
} from '../creation/source-readiness';

import { readTemplateDocumentEmptiness } from './document';
import { templatePreview } from './draft-database';
import scheduleTimeZones from './schedule-time-zones.json';
import { NESTED_REPEAT_PREFIX } from './metadata';
import { parseDatabaseRowTemplate } from './codec';
import { readTemplateRecords } from './storage';
import { DatabaseRowTemplateStore } from './store';

import type { DatabaseRowTemplate } from './types';

export const frequencies = ['daily', 'weekly', 'monthly', 'yearly'] as const;
export interface RepeatRule {
  frequency: (typeof frequencies)[number];
  interval: number;
  start: string;
  timezone: string;
  /** ISO weekdays, Monday = 1. Absent means follow the weekday of start. */
  weekdays?: number[];
}

export function defaultRule(): RepeatRule {
  return {
    frequency: 'weekly',
    start: dayjs().add(1, 'minute').format('YYYY-MM-DDTHH:mm'),
    interval: 1,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  };
}

// The wall-clock date in the configured zone already identifies its weekday.
// Reading it as UTC keeps a browser DST gap or offset from shifting that day.
export function startWeekday(start: string) {
  const day = new Date(start + 'Z').getUTCDay();

  return day === 0 ? 7 : day;
}

export function selectedWeekdays(rule: RepeatRule): number[] {
  if (rule.weekdays) return rule.weekdays;
  const day = startWeekday(rule.start);

  return Number.isNaN(day) ? [] : [day];
}

export function canonicalRule(rule: RepeatRule): RepeatRule {
  const { weekdays, ...base } = rule;

  // Keep the old four-field representation whenever it has the same meaning.
  if (!weekdays || (weekdays.length === 1 && weekdays[0] === startWeekday(rule.start))) return base;
  return { ...base, weekdays: [...weekdays].sort((a, b) => a - b) };
}

// Match chrono_tz::TZ_VARIANTS on Premium (0.10.0), the common set with
// Cloud. Browser ICU versions disagree on aliases such as Asia/Kathmandu.
// Only normalize case, preserving the exact zone used by the other client.
export { scheduleTimeZones };

let zonesByName: Map<string, string> | undefined;

export function scheduleTimeZone(input: string): string | undefined {
  if (typeof input !== 'string') return;
  zonesByName ??= new Map(scheduleTimeZones.map((zone) => [zone.toLowerCase(), zone]));
  return zonesByName.get(input.toLowerCase());
}

export function validInterval(interval: number) {
  return Number.isInteger(interval) && interval >= 1 && interval <= 365;
}

export function validStart(start: string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(start) || start < '1970' || start >= '2201') return false;
  // Validate the wall clock independently of the browser's DST transitions.
  const date = new Date(start + 'Z');

  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 16) === start;
}

function validTiming(rule: RepeatRule) {
  const { weekdays } = rule;

  if (
    weekdays !== undefined &&
    (rule.frequency !== 'weekly' ||
      !Array.isArray(weekdays) ||
      weekdays.length === 0 ||
      weekdays.length > 7 ||
      new Set(weekdays).size !== weekdays.length ||
      !weekdays.every((day) => Number.isInteger(day) && day >= 1 && day <= 7))
  )
    return false;

  return frequencies.includes(rule.frequency) && validInterval(rule.interval) && validStart(rule.start);
}

export function validRule(rule: RepeatRule) {
  return validTiming(rule) && !!scheduleTimeZone(rule.timezone);
}

function parseRule(value: string, allowZoneRepair = false): RepeatRule | null {
  if (value === '') return null;
  const rule = JSON.parse(value) as RepeatRule;

  // A stored zone may be an older offset or newer than this client's
  // zone data. Reopen it for correction or cancellation without rewriting it.
  const valid = allowZoneRepair ? typeof rule.timezone === 'string' && validTiming(rule) : validRule(rule);

  if (!valid) throw new Error('Invalid stored repeat rule');
  return canonicalRule(rule);
}

export interface TemplateParent {
  documentId: string;
  databaseId: string;
  depth: number;
}
export class LinkedTemplateError extends Error {}
export class TemplateChangedError extends Error {}
export class TemplateDepthError extends Error {}

function nestedSettings(raw: unknown): string {
  return raw === undefined ? '' : JSON.parse(String(raw)).settings;
}

// Match Cloud and Premium without changing the stored frequency or cursor.
function hasDailyNestingLimit(rule?: RepeatRule | null) {
  return (
    rule?.frequency === 'daily' || (rule?.frequency === 'weekly' && rule.interval === 1 && rule.weekdays?.length === 7)
  );
}

// Check only when introducing a child, not on every edit or autosave. A
// top-level rule is authoritative in Cloud. A nested rule is local to the
// owning draft, even when the workspace is connected.
export async function checkNewChildTemplate(
  owner: AtomicCreationOwner,
  database: YDatabase,
  templateId: string,
  depth: number,
  child: DatabaseRowTemplate,
  signal: AbortSignal
) {
  checkTemplateNesting(child, undefined, depth + 1);
  let settings: string;

  if (depth > 1) {
    const metas = database.get(YjsDatabaseKey.metas) as Y.Map<unknown>;

    settings = nestedSettings(metas.get(NESTED_REPEAT_PREFIX + templateId));
  } else {
    try {
      settings = await templateScheduleRequest(owner, database.get(YjsDatabaseKey.id), templateId, signal);
    } catch (error) {
      // Older Cloud servers have no schedules. A permission, sync or
      // transport error cannot prove that a running series is absent.
      if (!isUnsupportedRouteError(error)) throw error;
      settings = '';
    }
  }

  if (signal.aborted) throw new TemplateChangedError();
  owner.assertCurrent();
  if (hasDailyNestingLimit(parseRule(settings, true))) throw new TemplateDepthError();
}

// Mirror Cloud's three levels, counting the outer template as level one.
// Linked databases keep their own schedules. Repeated mounts of the same
// owned database describe one backing and must only be traversed once.
export function checkTemplateNesting(template: DatabaseRowTemplate, parent: RepeatRule | null | undefined, depth = 1) {
  if (depth > 3) throw new TemplateDepthError();
  const seen = new Set<string>();

  for (const child of template.embeddedDatabases) {
    if (child.isLinked || seen.has(child.sourceDatabaseId)) continue;
    seen.add(child.sourceDatabaseId);
    const archive = parseArchive(child.rawData, child.sourceDatabaseId);
    const metadata = archive.row_templates_meta;

    if (!metadata) continue;
    const doc = new Y.Doc();

    try {
      const metas = doc.getMap('metas');

      Object.entries(metadata).forEach(([key, value]) => metas.set(key, value));
      for (const record of readTemplateRecords(metas)) {
        if (hasDailyNestingLimit(parent) || depth === 3) throw new TemplateDepthError();
        const item = parseDatabaseRowTemplate(record);

        if (!item) throw new Error('Nested template is incomplete');
        const rule = metadata[NESTED_REPEAT_PREFIX + item.templateId];
        const schedule = parseRule(nestedSettings(rule));

        checkTemplateNesting(item, schedule, depth + 1);
      }
    } finally {
      doc.destroy();
    }
  }
}

export interface TemplateScope {
  workspaceId: string;
  database: YDatabase;
  databaseDoc: YDoc;
  viewId: string;
  assertCurrent: () => void;
  load: (source: DatabaseRowTemplate) => Promise<Y.Doc | null | undefined>;
}

function sources(scope: TemplateScope, owner: AtomicCreationOwner, signal: AbortSignal, databaseId: string) {
  const deadline = Date.now() + 30000;
  const check = () => {
    owner.assertCurrent();
    if (signal.aborted || Date.now() > deadline) throw new Error('Template request expired');
  };

  const source = new TemplateSources(
    {
      owner,
      signal,
      deadline,
      databaseId,
      restoreId: scope.databaseDoc.databaseRestoreId ?? ORIGINAL_DATABASE_RESTORE_ID,
    },
    check
  );

  return { source, check };
}

// A Web template can still use a live row document. Freeze the same canonical
// document and owned backings that the existing manual creation graph reads.
export async function freezeTemplate(
  scope: TemplateScope,
  template: DatabaseRowTemplate,
  signal: AbortSignal,
  persist = true
): Promise<DatabaseRowTemplate> {
  const owner = captureAtomicCreationOwner(scope.workspaceId, scope.assertCurrent);
  const databaseId = scope.database.get(YjsDatabaseKey.id);
  const { source, check } = sources(scope, owner, signal, databaseId);
  const doc = await scope.load(template);

  check();
  if (!doc || doc.store.pendingDs || doc.store.pendingStructs || readTemplateDocumentEmptiness(doc) === undefined)
    throw new Error('Template document is unavailable');
  const update = Y.encodeStateAsUpdate(doc);
  const copy = detachedDocument(update, template.docViewId);

  try {
    const archive = await new LegacyTemplateSnapshots(source, check).freezeDocument(copy, databaseId);
    const store = new DatabaseRowTemplateStore(scope.database);
    const latest = store.read().templates.find((item) => item.templateId === template.templateId);

    check();
    if (
      latest?.updatedAtMs !== template.updatedAtMs ||
      latest?.docViewId !== template.docViewId ||
      !isEqual(Y.encodeStateAsUpdate(doc), update)
    )
      throw new TemplateChangedError();
    const captured = {
      ...template,
      documentData: archive.doc_data,
      isDocumentEmpty: readTemplateDocumentEmptiness(copy) === true,
      embeddedDatabases: archive.embedded_databases.map((item) => ({
        sourceDatabaseId: item.source_database_id,
        sourceViewId: item.source_view_id,
        isLinked: item.is_linked,
        layoutType: item.layout_type,
        rawData: item.raw_data,
        name: item.name,
      })),
    };

    return persist ? store.upsert(captured) : captured;
  } finally {
    copy.destroy();
  }
}

async function awaitTemplateSync(scope: TemplateScope, owner: AtomicCreationOwner, signal: AbortSignal) {
  const { databaseDoc, database } = scope;
  const databaseId = database.get(YjsDatabaseKey.id);

  const deadline = Date.now() + 20000;
  const fence = await captureDatabaseStorageFence(databaseId, { required: true });
  const live = Y.encodeStateAsUpdate(databaseDoc);
  const persisted = await readPersistedDatabaseSource(databaseDoc, signal, fence);

  await waitForDatabaseViewSource(
    {
      databaseId,
      restoreId: databaseDoc.databaseRestoreId ?? ORIGINAL_DATABASE_RESTORE_ID,
      version: databaseDoc.version,
      live,
      persisted,
    },
    {
      assertCurrent: owner.assertCurrent,
      signal,
      deadline,
      read: async (_, timeoutMs) => {
        const results = await readCollabStates(
          owner.workspaceId,
          [{ objectId: databaseId, collabType: Types.Database }],
          { atomicCreationOwner: owner, signal, timeoutMs }
        );

        if (results.length !== 1) throw new Error('Missing template database');
        return results[0];
      },
    }
  );
  if (!(await matchesDatabaseStorageFence(fence))) throw new TemplateChangedError();
}

export async function openTemplateSchedule(
  scope: TemplateScope,
  templateId: string,
  parent: TemplateParent | null,
  signal: AbortSignal
) {
  const owner = captureAtomicCreationOwner(scope.workspaceId, scope.assertCurrent);
  const { viewId, database, databaseDoc } = scope;
  const id = database.get(YjsDatabaseKey.id);
  const store = new DatabaseRowTemplateStore(database);
  const key = NESTED_REPEAT_PREFIX + templateId;
  const version = databaseDoc.version;
  const restore = databaseDoc.databaseRestoreId;
  const current = () => {
    owner.assertCurrent();
    if (signal.aborted || databaseDoc.version !== version || databaseDoc.databaseRestoreId !== restore)
      throw new TemplateChangedError();
    const item = store.read().templates.find((entry) => entry.templateId === templateId);

    if (!item) throw new TemplateChangedError();
    return item;
  };

  const preview = templatePreview(databaseDoc);

  if (preview && (!parent || preview.linked || preview.parent !== parent.documentId || !preview.view(viewId)))
    throw new LinkedTemplateError();
  if (parent && !preview) {
    const { source } = sources(scope, owner, signal, parent.databaseId);
    const mounts = await source.mounts(viewId, parent.documentId, id);

    if (!mounts.some((item) => item.databaseId === id && item.viewId === viewId && !item.linked))
      throw new LinkedTemplateError();
  }

  const metadata = () => database.get(YjsDatabaseKey.metas) as Y.Map<unknown>;
  // A nested rule stays dormant in the owned backing until publication.
  // A normal Cloud rule is never read from or written to the local metadata.
  let raw = parent ? metadata().get(key) : undefined;
  const settings = parent ? nestedSettings(raw) : await templateScheduleRequest(owner, id, templateId, signal);

  current();
  return {
    rule: parseRule(settings, true),
    async save(input: RepeatRule | null) {
      let item = current();

      let rule: RepeatRule | null = null;

      if (input) {
        const timezone = scheduleTimeZone(input.timezone);

        if (!timezone || !validTiming(input)) throw new Error('Invalid schedule');
        rule = canonicalRule({ ...input, timezone });
      }

      if (rule && !item.documentData?.length && item.docViewId) item = await freezeTemplate(scope, item, signal);
      if (rule) checkTemplateNesting(item, rule, (parent?.depth ?? 0) + 1);
      const value = rule ? JSON.stringify(rule) : '';

      if (parent) {
        if (!isEqual(item, current()) || metadata().get(key) !== raw) throw new TemplateChangedError();
        if (!rule) metadata().delete(key);
        else
          metadata().set(
            key,
            JSON.stringify({ settings: value, view_id: viewId, cursor: Math.floor(Date.now() / 1000) - 60 })
          );
        raw = metadata().get(key);
        // The parent owns this rule. Its normal template save will sync it.
        if (preview) return;
        // Capture the child database only once its normal sync includes the
        // dormant schedule. Retrying after a timeout keeps the same owner.
        await awaitTemplateSync(scope, owner, signal);
        if (!isEqual(item, current()) || metadata().get(key) !== raw) throw new TemplateChangedError();
        return;
      }

      if (rule) await awaitTemplateSync(scope, owner, signal);
      if (!isEqual(item, current())) throw new TemplateChangedError();
      const saved = await templateScheduleRequest(owner, id, templateId, signal, { view_id: viewId, settings: value });

      if (!isEqual(parseRule(saved), rule)) throw new Error('Schedule was not saved');
    },
  };
}
