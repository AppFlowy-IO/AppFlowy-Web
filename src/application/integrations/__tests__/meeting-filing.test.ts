import { Node } from 'slate';
import { v5 as uuidv5 } from 'uuid';
import * as Y from 'yjs';

import { ERROR_CODE } from '@/application/constants';
import {
  CommittedRowActivationError,
  createCloudRow,
  CloudRowCreationIntent,
} from '@/application/database-yjs/creation/create-row';
import { decodeCreatedRowCollab } from '@/application/database-yjs/creation/encoded-collab';
import { prepareTemplateRowGraph } from '@/application/database-yjs/creation/row-template-graph';
import { FieldType } from '@/application/database-yjs/database.type';
import { ViewMetadataError } from '@/application/errors/view-metadata-error';
import { getWorkspaceDatabaseCatalog } from '@/application/services/domains/view';
import { getMentionableUsers } from '@/application/services/domains/workspace';
import { traverseBlock } from '@/application/slate-yjs/utils/convert';
import { getDocument } from '@/application/slate-yjs/utils/yjs';
import {
  AccessLevel,
  MentionablePerson,
  MentionPersonRole,
  View,
  ViewLayout,
  YDoc,
  YjsEditorKey,
  YSharedRoot,
} from '@/application/types';
import type { AppOperationsContextType } from '@/components/app/contexts/AppOperationsContext';
import { getServerInfoSnapshot } from '@/utils/server-info';

import { findMeetingTrashItem, MeetingDestinationUnavailable } from '../meeting-destination-trash';
import {
  loadMeetingDestination,
  meetingDatabaseView,
  meetingDestinationForView,
  meetingFilingView,
  resolveMeetingDestination,
  sameMeetingDestination,
} from '../meeting-filing';
import { calendarMeetingPage, fileCalendarMeeting } from '../meeting-page';
import {
  ensureDefaultMeetingDatabase,
  getMeetingPolicy,
  getMeetingSettings,
  MeetingPreferences,
} from '../meeting-settings';

jest.mock('../meeting-settings', () => ({
  ensureDefaultMeetingDatabase: jest.fn(),
  getMeetingPolicy: jest.fn(),
  getMeetingSettings: jest.fn(),
}));
jest.mock('@/utils/server-info', () => ({
  ...jest.requireActual('@/utils/server-info'),
  getServerInfoSnapshot: jest.fn(() => ({ status: 'loading' })),
}));
jest.mock('@/application/services/domains/workspace', () => ({ getMentionableUsers: jest.fn() }));
jest.mock('@/application/services/domains/view', () => ({
  ...jest.requireActual('@/application/services/domains/view'),
  getWorkspaceDatabaseCatalog: jest.fn(),
}));
jest.mock('@/application/database-yjs/creation/create-row', () => ({
  ...jest.requireActual('@/application/database-yjs/creation/create-row'),
  createCloudRow: jest.fn(),
}));

const event = {
  id: 'event',
  workspaceId: 'workspace',
  connectionId: 'connection',
  seriesId: 'series',
  summary: 'Planning',
  start: Date.parse('2026-01-01T01:02:03Z'),
  meetUrl: 'https://meet.google.com/abc-defg-hij',
  attendees: [{ email: 'member@example.test' }],
};
const page = calendarMeetingPage(event, 'Planning', 'Attendees');
const viewId = 'a9c430ac-35c2-47f6-9f62-64058c8081f2';
const databaseId = 'f7873417-5a12-491b-ab04-ed9a01caf95b';
const database = { mode: 'database' as const, view_id: viewId, database_id: databaseId, required_for_all: false };
const target = { view_id: viewId, layout: ViewLayout.Grid, extra: { database_id: databaseId }, name: 'Work' } as View;
const container = {
  ...target,
  view_id: 'container',
  name: 'Meetings',
  extra: { is_database_container: true, is_space: false },
  children: [target],
};
const saved = { kind: 'database' as const, id: 'container', databaseId, name: 'Meetings' };
const tab = { ...saved, id: viewId };
const defaults: MeetingPreferences = {
  transcriptLanguage: 'auto',
  speakerLabels: true,
  autoShare: false,
  retention: 'never',
  filingRules: [],
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getWorkspaceDatabaseCatalog).mockResolvedValue([]);
  jest.mocked(getMeetingSettings).mockResolvedValue({ revision: null, preferences: defaults });
  jest.mocked(getMeetingPolicy).mockResolvedValue(database);
});

it('enforces required filing and matches series by connection and ID before personal and optional defaults', () => {
  const prefs: MeetingPreferences = {
    ...defaults,
    defaultDestination: { kind: 'privateSpace' },
    filingRules: [
      {
        connectionId: 'connection',
        seriesId: 'series',
        title: 'Planning',
        destination: { kind: 'page', id: 'page', name: 'Notes' },
      },
    ],
  };

  expect(resolveMeetingDestination(event, { ...database, required_for_all: true }, prefs)).toMatchObject({
    kind: 'database',
    databaseId,
  });
  expect(resolveMeetingDestination(event, database, prefs)).toEqual(prefs.filingRules[0].destination);
  const merged = { ...event, connectionId: 'other', relatedSeries: [{ connectionId: 'connection', seriesId: 'series' }] };

  expect(resolveMeetingDestination(merged, database, prefs)).toEqual(prefs.filingRules[0].destination);
  const conflict: MeetingPreferences = {
    ...prefs,
    defaultDestination: saved,
    filingRules: [...prefs.filingRules, {
      connectionId: 'other', seriesId: 'series', title: 'Team', destination: { kind: 'privateSpace' },
    }],
  };

  expect(resolveMeetingDestination(merged, database, conflict)).toEqual({ kind: 'privateSpace' });
  expect(resolveMeetingDestination(merged, { ...database, required_for_all: true }, conflict)).toMatchObject({
    kind: 'database', databaseId, id: viewId,
  });
  expect(resolveMeetingDestination({ ...event, connectionId: 'other' }, database, prefs)).toEqual(
    prefs.defaultDestination
  );
  expect(resolveMeetingDestination(event, database, defaults)).toMatchObject({ kind: 'database', databaseId });
  expect(resolveMeetingDestination(event, database, undefined)).toEqual({ kind: 'privateSpace' });
  expect(meetingDestinationForView({ ...target, access_level: AccessLevel.ReadOnly })).toBeUndefined();
});

it('avoids optional shared filing and setup while calendar identities are incomplete', async () => {
  const incomplete = { ...event, calendarReadIncomplete: true };
  const preferences = { ...defaults, defaultDestination: saved };

  expect(resolveMeetingDestination(incomplete, database, preferences)).toEqual({ kind: 'privateSpace' });
  expect(resolveMeetingDestination(incomplete, { ...database, required_for_all: true }, preferences))
    .toMatchObject({ kind: 'database', databaseId, id: viewId });
  jest.mocked(getMeetingPolicy).mockResolvedValue({ mode: 'disabled' });
  await jest.mocked(getServerInfoSnapshot).withImplementation(
    () => ({ status: 'available', info: { enable_page_history: false, supports_meeting_grid: true } }),
    async () => {
      await expect(loadMeetingDestination(incomplete, new AbortController().signal, true)).resolves
        .toEqual({ kind: 'privateSpace' });
      expect(ensureDefaultMeetingDatabase).not.toHaveBeenCalled();
    }
  );
});

it('requires a writable unlocked destination when filing and moving', async () => {
  const readOnly = { ...target, access_level: AccessLevel.ReadOnly };
  const folder = { ...container, is_locked: true, children: [target] };

  for (const purpose of ['file', 'move'] as const) {
    expect(meetingDestinationForView(folder, tab, undefined, purpose)).toBeUndefined();
    expect(meetingDestinationForView({ ...container, children: [readOnly] }, tab, undefined, purpose)).toBeUndefined();
    expect(meetingDestinationForView(container, tab, undefined, purpose)).toEqual(tab);
  }

  await expect(meetingDatabaseView(event.workspaceId, folder, saved)).resolves.toBeUndefined();
  await expect(meetingDatabaseView(event.workspaceId, readOnly, tab)).resolves.toBeUndefined();
  await expect(meetingDatabaseView('other', { ...target, workspace_id: event.workspaceId }, tab))
    .resolves.toBeUndefined();
  await expect(meetingFilingView(event.workspaceId, readOnly, tab)).resolves.toBeUndefined();
});

it('excludes standalone pages when moving between meeting databases', () => {
  const page = { ...target, layout: ViewLayout.Document, extra: undefined };

  expect(meetingDestinationForView(page, tab, undefined, 'move')).toBeUndefined();
  expect(meetingDestinationForView(page)).toMatchObject({ kind: 'page' });
});

it('selects a visible, writable row tab and keeps previously saved tab IDs', () => {
  const board = { ...target, layout: ViewLayout.Board, view_id: 'board' };
  const databaseView = {
    ...container,
    children: [
      { ...target, view_id: 'form', layout: ViewLayout.Form },
      { ...target, view_id: 'chart', layout: ViewLayout.Chart },
      { ...target, view_id: 'dashboard', layout: ViewLayout.Dashboard },
      { ...target, view_id: 'widget', extra: { ...target.extra, is_space: false, dashboard_owner: 'dashboard' } },
      { ...target, view_id: 'embed', extra: { ...target.extra, is_space: false, embedded: true } },
      { ...target, view_id: 'readonly', access_level: AccessLevel.ReadOnly },
      { ...target, view_id: 'locked', is_locked: true },
      target,
      board,
    ],
  };
  const item = { icon: null, embedded: false, parent_view_id: null, name: 'Meetings', layout: ViewLayout.Grid };
  const entry = {
    databaseId,
    container: { ...item, is_container: true, view_id: 'container' },
    primaryView: { ...item, is_container: false, view_id: 'board', parent_view_id: 'container' },
  };

  expect(meetingDestinationForView(databaseView)).toEqual(tab);
  expect(meetingDestinationForView(databaseView, saved, entry)).toEqual({ ...tab, id: 'board' });
  expect(meetingDestinationForView(databaseView, tab, entry)).toEqual(tab);
  expect(
    meetingDestinationForView(databaseView, saved, {
      ...entry,
      primaryView: { ...entry.primaryView, dashboard_owner: 'dashboard' },
    })
  ).toEqual(tab);
  expect(sameMeetingDestination(saved, tab)).toBe(false);
  expect(meetingDestinationForView({ ...databaseView, is_locked: true })).toBeUndefined();
  expect(meetingDestinationForView({ ...databaseView, children: [] })).toBeUndefined();
});

it('files into the saved embedded grid and offers its document-owned container once', async () => {
  const embedded = {
    ...target,
    name: 'Grid',
    parent_view_id: container.view_id,
    extra: { database_id: databaseId, is_space: false, embedded: true },
  };
  const folder = {
    ...container,
    parent_view_id: 'document',
    extra: { ...container.extra, database_id: databaseId, embedded: true },
    children: [embedded],
  };
  const item = { icon: null, embedded: true, name: folder.name, layout: ViewLayout.Grid };
  const entry = {
    databaseId,
    container: { ...item, is_container: true, view_id: folder.view_id, parent_view_id: 'document' },
    primaryView: { ...item, is_container: false, view_id: viewId, parent_view_id: folder.view_id },
  };

  await expect(meetingFilingView(event.workspaceId, embedded, tab)).resolves.toBe(embedded);
  expect(getWorkspaceDatabaseCatalog).not.toHaveBeenCalled();
  expect(meetingDestinationForView(embedded)).toBeUndefined();
  expect(meetingDestinationForView(folder)).toEqual(tab);
  expect(meetingDestinationForView(folder, tab, entry)).toEqual(tab);
  jest
    .mocked(getWorkspaceDatabaseCatalog)
    .mockResolvedValue([{ database_id: databaseId, views: [entry.container, entry.primaryView] }]);
  await expect(meetingFilingView(event.workspaceId, folder, saved)).resolves.toBe(embedded);
  const legacy = { ...embedded, extra: { is_space: false, embedded: true } };

  await expect(meetingFilingView(event.workspaceId, legacy, tab)).resolves.toBe(legacy);
  for (const unavailable of [
    { ...embedded, access_level: AccessLevel.ReadOnly },
    { ...embedded, is_locked: true },
    { ...embedded, extra: { ...embedded.extra, database_id: 'other' } },
    { ...embedded, extra: { ...embedded.extra, dashboard_owner: 'dashboard' } },
    { ...embedded, extra: { ...embedded.extra, linked_dashboard_source: true } },
  ]) {
    await expect(meetingFilingView(event.workspaceId, unavailable, tab)).resolves.toBeUndefined();
  }

  expect(
    meetingDestinationForView({ ...folder, children: [{ ...embedded, parent_view_id: 'elsewhere' }] })
  ).toBeUndefined();
});

it('refuses ambiguous, unrelated, inaccessible and cross-workspace targets', async () => {
  const other = { ...target, view_id: 'other', extra: { database_id: 'other', is_space: false } };

  for (const unavailable of [
    { ...container, children: [target, other] },
    { ...container, children: [other] },
    { ...container, children: [{ ...target, parent_view_id: 'another' }] },
    { ...container, children: [{ ...target, workspace_id: 'another' }] },
    { ...container, children: [{ ...target, access_level: AccessLevel.ReadOnly }] },
    { ...container, extra: { ...container.extra, database_id: 'other' } },
    { ...container, workspace_id: 'another' },
    { ...container, view_id: 'replacement' },
  ]) {
    await expect(meetingFilingView(event.workspaceId, unavailable, saved)).resolves.toBeUndefined();
  }
});

it('uses a matching catalog entry for legacy views missing database IDs and tolerates old catalog endpoints', async () => {
  const legacy = { ...target, extra: null };
  const entry = { icon: null, embedded: false, parent_view_id: null, name: 'Meetings', layout: ViewLayout.Grid };

  jest.mocked(getWorkspaceDatabaseCatalog).mockResolvedValue([
    {
      database_id: databaseId,
      views: [
        { ...entry, view_id: 'container', is_container: true },
        { ...entry, view_id: viewId, is_container: false, parent_view_id: 'container' },
      ],
    },
  ]);
  await expect(meetingFilingView(event.workspaceId, { ...container, children: [legacy] }, saved)).resolves.toBe(legacy);
  await expect(meetingFilingView(event.workspaceId, legacy, tab)).resolves.toBe(legacy);
  jest.mocked(getWorkspaceDatabaseCatalog).mockRejectedValue(new Error('unsupported'));
  await expect(meetingFilingView(event.workspaceId, legacy, tab)).resolves.toBeUndefined();
  await expect(meetingFilingView(event.workspaceId, container, saved)).resolves.toBe(target);
  const cancelled = new DOMException('session changed', 'AbortError');

  jest.mocked(getWorkspaceDatabaseCatalog).mockRejectedValueOnce(cancelled);
  await expect(meetingFilingView(event.workspaceId, container, saved)).rejects.toBe(cancelled);
});

function meetingDatabaseDoc(id: string, view: string) {
  const doc = new Y.Doc({ guid: id }) as YDoc;
  const db = new Y.Map();

  doc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, db);
  db.set('id', id);
  db.set('views', new Y.Map([[view, new Y.Map([['is_inline', false]])]]));
  db.set('fields', new Y.Map([['title', new Y.Map<unknown>([['is_primary', true], ['ty', 0]])]]));
  return doc;
}

describe('filing new notes as a workspace member', () => {
  const adHoc = { workspaceId: event.workspaceId, start: event.start, attendees: [] as [] };
  const personal = { ...tab, id: uuidv5('personal-tab', viewId), databaseId: uuidv5('personal', databaseId) };
  const series = { ...tab, id: uuidv5('series-tab', viewId), databaseId: uuidv5('series', databaseId) };
  const preferences = {
    ...defaults,
    defaultDestination: personal,
    filingRules: [
      { connectionId: event.connectionId, seriesId: event.seriesId, title: event.summary, destination: series },
    ],
  };
  const ops = {
    loadViewMeta: jest.fn(),
    loadView: jest.fn(),
    createRow: jest.fn(),
    addPage: jest.fn(),
    createSpaceWithInitialPage: jest.fn(),
  };
  const create = (source: typeof adHoc | typeof event) =>
    fileCalendarMeeting(
      ops as unknown as AppOperationsContextType,
      source,
      '626259007224418304',
      calendarMeetingPage(source, 'Planning', 'Attendees'),
      'Meetings',
      new AbortController().signal
    );

  afterEach(() => {
    expect(ops.addPage).not.toHaveBeenCalled();
    expect(ops.createSpaceWithInitialPage).not.toHaveBeenCalled();
    expect(ensureDefaultMeetingDatabase).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'inherits the optional workspace default', source: adHoc, prefs: defaults, required: false, expected: tab },
    { name: 'overrides an optional default', source: adHoc, prefs: preferences, required: false, expected: personal },
    { name: 'applies a series rule before an override', source: event, prefs: preferences, required: false, expected: series },
    { name: 'ignores a stale override when required', source: adHoc, prefs: preferences, required: true, expected: tab },
    { name: 'ignores both override and series rule when required', source: event, prefs: preferences, required: true, expected: tab },
  ])('$name', async ({ source, prefs, required, expected }) => {
    const doc = meetingDatabaseDoc(expected.databaseId, expected.id);

    jest.mocked(getMeetingSettings).mockResolvedValue({ revision: 'member', preferences: prefs });
    jest.mocked(getMeetingPolicy).mockResolvedValue({ ...database, required_for_all: required });
    ops.loadViewMeta.mockResolvedValue({ ...target, view_id: expected.id, extra: { database_id: expected.databaseId } });
    ops.loadView.mockResolvedValue(doc);
    jest.mocked(createCloudRow).mockImplementationOnce(async (intent) => intent.rowId);

    const created = await create(source);

    expect(createCloudRow).toHaveBeenCalledTimes(1);
    expect(jest.mocked(createCloudRow).mock.calls[0][0]).toMatchObject({
      workspaceId: event.workspaceId,
      databaseId: expected.databaseId,
      sourceViewId: expected.id,
      rowId: created.rowId,
    });
    expect(created.viewId).toBe(expected.id);
    doc.destroy();
  });

  it.each([
    { name: 'inherited', required: false, prefs: defaults, source: event, expected: tab },
    { name: 'personal', required: false, prefs: preferences, source: adHoc, expected: personal },
    { name: 'required', required: true, prefs: preferences, source: event, expected: tab },
  ])('blocks a read-only $name database without a fallback', async ({ required, prefs, source, expected }) => {
    jest.mocked(getMeetingPolicy).mockResolvedValue({ ...database, required_for_all: required });
    jest.mocked(getMeetingSettings).mockResolvedValue({ revision: 'member', preferences: prefs });
    ops.loadViewMeta.mockResolvedValue({
      ...target,
      view_id: expected.id,
      extra: { database_id: expected.databaseId },
      access_level: AccessLevel.ReadOnly,
    });

    await expect(create(source)).rejects.toThrow('Meeting destination is no longer available');
    expect(ops.loadViewMeta).toHaveBeenCalledWith(expected.id, undefined, expect.objectContaining({ authoritative: true }));
    expect(ops.loadView).not.toHaveBeenCalled();
    expect(createCloudRow).not.toHaveBeenCalled();
  });

  it('distinguishes a missing destination from transport and permission errors', async () => {
    ops.loadViewMeta.mockRejectedValueOnce(new ViewMetadataError('not_found'));
    await expect(create(adHoc)).rejects.toMatchObject({
      destination: { kind: 'database', id: viewId, databaseId },
      checkTrash: true,
    });
    const offline = new Error('offline');

    ops.loadViewMeta.mockRejectedValueOnce(offline);
    await expect(create(adHoc)).rejects.toBe(offline);
    ops.loadViewMeta.mockResolvedValueOnce({ ...target, access_level: AccessLevel.ReadOnly });
    await expect(create(adHoc)).rejects.toMatchObject({ checkTrash: false });
    expect(createCloudRow).not.toHaveBeenCalled();
  });

  it('allows checking Trash for a tab hidden by an inaccessible parent', async () => {
    ops.loadViewMeta.mockRejectedValueOnce({ code: ERROR_CODE.NOT_HAS_PERMISSION });
    await expect(create(adHoc)).rejects.toMatchObject({
      destination: { kind: 'database', id: viewId, databaseId },
      checkTrash: true,
    });
    expect(createCloudRow).not.toHaveBeenCalled();
  });

  it('does not switch to a new policy destination on retry', async () => {
    jest.mocked(getMeetingPolicy).mockResolvedValue({ ...database, required_for_all: true });
    await expect(
      fileCalendarMeeting(
        ops as unknown as AppOperationsContextType,
        adHoc,
        '626259007224418304',
        page,
        'Meetings',
        new AbortController().signal,
        undefined,
        undefined,
        personal
      )
    ).rejects.toBeInstanceOf(MeetingDestinationUnavailable);
    expect(ops.loadViewMeta).not.toHaveBeenCalled();
    expect(createCloudRow).not.toHaveBeenCalled();
  });

  it('only matches a saved page or a database root from this workspace', () => {
    const root = { ...container, extra: { ...container.extra, database_id: databaseId } };

    expect(findMeetingTrashItem('workspace', tab, [root])).toBe(root);
    expect(findMeetingTrashItem('workspace', tab, [{ ...root, workspace_id: 'other' }])).toBeUndefined();
    expect(findMeetingTrashItem('workspace', tab, [{ ...root, view_id: '' }])).toBeUndefined();
    expect(findMeetingTrashItem('workspace', tab, [{ ...root, is_locked: true }])).toBeUndefined();
    expect(findMeetingTrashItem('workspace', tab, [{ ...root, access_level: AccessLevel.ReadOnly }])).toBeUndefined();
    expect(findMeetingTrashItem('workspace', tab, [{ ...root, extra: { ...root.extra, embedded: true } }])).toBeUndefined();
    expect(findMeetingTrashItem('workspace', tab, [{ ...root, children: [{ ...target, view_id: 'other' }] }])).toBeUndefined();
    const notePage = { ...target, layout: ViewLayout.Document, extra: null };

    expect(findMeetingTrashItem('workspace', { kind: 'page', id: viewId, name: 'Work' }, [notePage])).toBe(notePage);
  });

  it('propagates lost edit access at dispatch without writing to another database', async () => {
    const doc = meetingDatabaseDoc(databaseId, viewId);

    jest.mocked(getMeetingPolicy).mockResolvedValue({ ...database, required_for_all: true });
    jest.mocked(getMeetingSettings).mockResolvedValue({ revision: 'member', preferences });
    ops.loadViewMeta.mockResolvedValue(target);
    ops.loadView.mockResolvedValue(doc);
    jest.mocked(createCloudRow).mockRejectedValueOnce(new Error('Edit access revoked'));

    await expect(create(adHoc)).rejects.toThrow('Edit access revoked');
    expect(createCloudRow).toHaveBeenCalledTimes(1);
    expect(jest.mocked(createCloudRow).mock.calls[0][0].databaseId).toBe(databaseId);
    doc.destroy();
  });
});

it('does not share a note if the owner policy changes during the destination lookup', async () => {
  const ops = {
    addPage: jest.fn(),
    loadViewMeta: jest.fn().mockResolvedValue({ view_id: 'page', name: 'Shared', layout: ViewLayout.Document }),
  };

  jest.mocked(getMeetingSettings).mockResolvedValue({
    revision: null,
    preferences: {
      ...defaults,
      defaultDestination: { kind: 'page', id: 'page', name: 'Shared' },
    },
  });
  jest
    .mocked(getMeetingPolicy)
    .mockResolvedValueOnce(database)
    .mockResolvedValueOnce({ ...database, required_for_all: true });
  await expect(
    fileCalendarMeeting(
      ops as unknown as AppOperationsContextType,
      event,
      'private',
      page,
      'Meetings',
      new AbortController().signal
    )
  ).rejects.toThrow('Meeting destination changed');
  expect(ops.addPage).not.toHaveBeenCalled();
  expect(createCloudRow).not.toHaveBeenCalled();
});

describe('New meeting in the private Grid', () => {
  const rowId = '20845718-dcf1-4c80-a1bb-50f25a7be30f';
  const createFromTemplate = jest.fn();
  const grid = { ...tab, createFromTemplate };
  const ops = {
    loadViewMeta: jest.fn().mockResolvedValue(target),
    loadView: jest.fn(),
  };
  const create = () =>
    fileCalendarMeeting(
      ops as unknown as AppOperationsContextType,
      { workspaceId: event.workspaceId, start: event.start, attendees: [], grid },
      'private',
      page,
      'Meetings',
      new AbortController().signal
    );

  it('refuses to file through a saved tab when the owning Grid has since been locked', async () => {
    ops.loadViewMeta
      .mockResolvedValueOnce({ ...target, parent_view_id: container.view_id })
      .mockResolvedValueOnce({ ...container, is_locked: true });
    await expect(create()).rejects.toThrow('Meeting destination is no longer available');
    expect(ops.loadViewMeta).toHaveBeenCalledWith(container.view_id, undefined, expect.objectContaining({ authoritative: true }));
    expect(createFromTemplate).not.toHaveBeenCalled();
    expect(ops.loadView).not.toHaveBeenCalled();
    expect(createCloudRow).not.toHaveBeenCalled();
  });

  it('opens the one committed row without issuing an authored create after an activation error', async () => {
    createFromTemplate.mockRejectedValueOnce(new CommittedRowActivationError(rowId, new Error('delayed')));
    await expect(create()).resolves.toEqual({ viewId, rowId, documentId: uuidv5('document_id', rowId) });
    expect(getMeetingPolicy).toHaveBeenCalledTimes(2);
    expect(createFromTemplate).toHaveBeenCalledWith(page.name);
    expect(createFromTemplate).toHaveBeenCalledTimes(1);
    expect(ops.loadView).not.toHaveBeenCalled();
    expect(createCloudRow).not.toHaveBeenCalled();
  });

  it('does not retry a failed template with a second authored row', async () => {
    createFromTemplate.mockRejectedValueOnce(new Error('template unavailable'));
    await expect(create()).rejects.toThrow('template unavailable');
    expect(createFromTemplate).toHaveBeenCalledTimes(1);
    expect(ops.loadView).not.toHaveBeenCalled();
    expect(createCloudRow).not.toHaveBeenCalled();
  });

  it('rechecks mandatory workspace policy before dispatching the selected template', async () => {
    jest
      .mocked(getMeetingPolicy)
      .mockResolvedValueOnce(database)
      .mockResolvedValueOnce({
        ...database,
        view_id: 'other',
        required_for_all: true,
      });
    await expect(create()).rejects.toThrow('Meeting destination changed');
    expect(createFromTemplate).not.toHaveBeenCalled();
    expect(createCloudRow).not.toHaveBeenCalled();
  });

  it('uses the enforced destination instead of dispatching on the private Grid', async () => {
    jest.mocked(getMeetingPolicy).mockResolvedValue({ ...database, view_id: 'other', required_for_all: true });
    ops.loadViewMeta.mockResolvedValueOnce({ ...target, view_id: 'other' });
    ops.loadView.mockRejectedValueOnce(new Error('enforced database unavailable'));
    await expect(create()).rejects.toThrow('enforced database unavailable');
    expect(ops.loadView).toHaveBeenCalledWith('other', false, false, expect.objectContaining({ databaseId }));
    expect(createFromTemplate).not.toHaveBeenCalled();
    expect(createCloudRow).not.toHaveBeenCalled();
  });
});

it.each(['preflight', 'expired', 'sent'])('checks calendar ownership at row dispatch (%s)', async (stage) => {
  const doc = meetingDatabaseDoc(databaseId, viewId);
  const controller = new AbortController();
  const ops = {
    loadViewMeta: jest.fn().mockResolvedValue(target),
    loadView: jest.fn().mockResolvedValue(doc),
    createRow: jest.fn(),
  };

  let ready = false;
  const beforeCreate = jest.fn(() => {
    expect(ready).toBe(true);
    if (stage === 'expired') throw new Error('Reservation expired');
  });

  jest.mocked(createCloudRow).mockImplementationOnce(async (intent) => {
    const row = intent.rowDoc.getMap('data').get('data') as Y.Map<unknown>;

    expect(row.get('created_by')).toBe('626259007224418304');
    expect(row.get('last_edited_by')).toBe('626259007224418304');
    if (stage === 'preflight') controller.abort();
    intent.assertCurrent();
    ready = true;
    intent.onDispatch?.();
    controller.abort();
    intent.assertCurrent();
    intent.onDispatch?.(); // A transport retry sends the same command.
    return intent.rowId;
  });

  const creating = fileCalendarMeeting(
    ops as unknown as AppOperationsContextType, event, '626259007224418304', page, 'Meetings', controller.signal, beforeCreate
  );

  if (stage === 'preflight') {
    await expect(creating).rejects.toMatchObject({ name: 'AbortError' });
    expect(beforeCreate).not.toHaveBeenCalled();
  } else if (stage === 'expired') {
    await expect(creating).rejects.toThrow('Reservation expired');
    expect(controller.signal.aborted).toBe(false);
  } else {
    const created = await creating;

    expect(beforeCreate).toHaveBeenCalledTimes(2);
    expect(created.rowId).toBe(jest.mocked(createCloudRow).mock.calls[0][0].rowId);
    expect(created.documentId).toBe(uuidv5('document_id', created.rowId!));
  }

  doc.destroy();
});

it.each([false, true])('publishes the row and meeting document together with fresh IDs (renamed fields: %s)', async (renamed) => {
  const doc = new Y.Doc({ guid: databaseId }) as YDoc;
  const db = new Y.Map();
  const ops = {
    loadViewMeta: jest.fn().mockResolvedValue(target),
    loadView: jest.fn().mockResolvedValue(doc),
    createRow: jest.fn(),
    addPage: jest.fn(),
  };

  doc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, db);
  db.set('id', databaseId);
  db.set('views', new Y.Map([[viewId, new Y.Map([['is_inline', false]])]]));
  db.set(
    'fields',
    new Y.Map([
      [
        'title',
        new Y.Map<unknown>([
          ['is_primary', true],
          ['name', 'Title'],
          ['ty', 0],
        ]),
      ],
      [
        'scheduled',
        new Y.Map<unknown>([
          ['name', ' DATE '],
          ['ty', 2],
        ]),
      ],
      [
        'people',
        new Y.Map<unknown>([
          ['name', 'Attendees'],
          ['ty', 0],
        ]),
      ],
    ])
  );
  const ids = new Set<string>();
  const member = uuidv5('member', databaseId);
  const attendees = [
    ...event.attendees,
    { email: ' MEMBER@example.test ' },
    { email: 'guest@example.test', displayName: 'Alex' },
    { email: 'ambiguous@example.test' },
    { email: 'outside@example.test' },
  ];
  const directory = [
    { person_id: member, uid: '9007199254740993', email: 'Member@example.test', role: MentionPersonRole.Member },
    { person_id: uuidv5('guest', databaseId), uid: '2', email: 'guest@example.test', role: MentionPersonRole.Guest },
    ...['3', '4'].map((uid) => ({
      person_id: uuidv5(uid, databaseId),
      uid,
      email: 'ambiguous@example.test',
      role: MentionPersonRole.Member,
    })),
  ] as MentionablePerson[];

  jest.mocked(getMentionableUsers).mockResolvedValueOnce(directory).mockRejectedValueOnce(new Error('Offline'));

  jest.mocked(createCloudRow).mockImplementation(async (request: CloudRowCreationIntent) => {
    const graph = await prepareTemplateRowGraph({
      owner: {
        serverUrl: 'https://test.invalid',
        workspaceId: event.workspaceId,
        userId: 'user',
        assertCurrent: jest.fn(),
      },
      databaseId,
      restoreId: '00000000-0000-0000-0000-000000000000',
      sourceViewId: viewId,
      requestId: uuidv5('request', request.rowId),
      rowId: request.rowId,
      position: request.position,
      positionViewIds: [viewId],
      rowDoc: request.rowDoc,
      template: request.template!,
      documentState: request.documentState!,
      signal: new AbortController().signal,
      deadline: Date.now() + 10000,
      assertCurrent: request.assertCurrent,
    });

    if (graph.kind !== 'seeded' || !graph.request.row.document) throw new Error('Expected row with an initial document');
    expect(graph.request.document_name).toBe('Planning');
    const encoded = graph.request.row;
    const published = new Y.Doc();

    Y.applyUpdate(published, decodeCreatedRowCollab(encoded.collab).state);
    const row = published.getMap('data').get('data') as Y.Map<unknown>;
    const meta = published.getMap('data').get('meta') as Y.Map<unknown>;

    expect(meta.get(uuidv5('is_document_empty', request.rowId))).toBe(false);

    expect((row.get('cells') as Y.Map<Y.Map<string>>).get('title')?.get('data')).toBe('Planning');
    const cells = row.get('cells') as Y.Map<Y.Map<string>>;

    if (ids.size === 0) {
      expect(cells.get('scheduled')?.get('data')).toBe(String(event.start / 1000));
      expect(cells.get('scheduled')?.get('include_time')).toBe(true);
      expect(cells.get('people')?.get('data')).toBe('member@example.test');
    } else if (ids.size >= 2) {
      const external = 'Alex (guest@example.test), ambiguous@example.test, outside@example.test';

      expect(cells.has('unrelated')).toBe(false);
      if (ids.size === 2) {
        expect(cells.get('people')?.get('data')).toBe(JSON.stringify([member]));
        expect(cells.get('external')?.get('data')).toBe(external);
      } else {
        expect(cells.has('people')).toBe(false);
        expect(cells.get('external')?.get('data')).toBe('member@example.test, ' + external);
      }
    } else {
      expect(cells.has('scheduled')).toBe(false);
      expect(cells.has('duplicate')).toBe(false);
      expect(cells.has('people')).toBe(false);
    }

    const document = new Y.Doc();

    Y.applyUpdate(document, decodeCreatedRowCollab(graph.request.row.document).state);
    const root = document.getMap(YjsEditorKey.data_section) as YSharedRoot;
    const tree = traverseBlock(String(getDocument(root).get(YjsEditorKey.page_id)), root)!;
    const meeting = tree.children.find((node) => 'type' in node && node.type === 'ai_meeting')!;

    expect(meeting).toMatchObject({
      data: { show_notes_directly: true, recording_state: 'idle', date: '2026-01-01T01:02:03.000Z' },
    });
    expect(Node.string(meeting)).toContain('member@example.test');
    if (ids.size >= 2) expect(Node.string(meeting)).toContain('Alex (guest@example.test)');
    ids.add((meeting as { blockId: string }).blockId);
    published.destroy();
    document.destroy();
    return request.rowId;
  });
  for (let index = 0; index < 4; index++) {
    if (index === 1) {
      // A legacy policy can name the folder container, which has no Yjs row orders.
      jest.mocked(getMeetingPolicy).mockResolvedValue({ ...database, view_id: 'container' });
      ops.loadViewMeta.mockResolvedValue(container);
      const fields = db.get('fields') as Y.Map<Y.Map<unknown>>;

      fields.set(
        'duplicate',
        new Y.Map<unknown>([
          ['name', 'Date'],
          ['ty', 2],
        ])
      );
      fields.get('people')!.set('ty', 2);
    }

    if (index === 2) {
      const fields = db.get('fields') as Y.Map<Y.Map<unknown>>;

      fields.get('people')!.set('ty', FieldType.Person);
      fields.set(
        'external',
        new Y.Map<unknown>([
          ['name', 'External attendees'],
          ['ty', FieldType.RichText],
        ])
      );
      if (renamed) {
        db.set('metas', new Y.Map([
          ['meeting_field:Attendees', 'people'],
          ['meeting_field:External attendees', 'external'],
        ]));
        fields.get('people')!.set('name', 'Team');
        fields.get('external')!.set('name', 'Guests');
        fields.set('unrelated', new Y.Map<unknown>([['name', 'Attendees'], ['ty', FieldType.Person]]));
      }
    }

    const source = index >= 2 ? { ...event, attendees } : event;
    const created = await fileCalendarMeeting(
      ops as unknown as AppOperationsContextType,
      source,
      'private',
      calendarMeetingPage(source, 'Planning', 'Attendees'),
      'Meetings',
      new AbortController().signal
    );

    expect(ops.loadView).toHaveBeenLastCalledWith(viewId, false, false, expect.objectContaining({ databaseId }));
    expect(created.viewId).toBe(viewId);
    expect(created.documentId).toBe(uuidv5('document_id', created.rowId!));
  }

  expect(ids.size).toBe(4);
  expect(getMentionableUsers).toHaveBeenCalledTimes(2);
  expect(ops.addPage).not.toHaveBeenCalled();
  expect(createCloudRow).toHaveBeenCalledTimes(4);
  doc.destroy();
});

it.each([{}, { supports_meeting_grid: false }])('skips default setup without Grid support (%j)', async (info) => {
  jest.mocked(getServerInfoSnapshot).mockReturnValueOnce({
    status: 'available',
    info: { ...info, enable_page_history: false },
  });
  jest.mocked(getMeetingPolicy).mockResolvedValueOnce({ mode: 'disabled' });
  await expect(loadMeetingDestination(event, new AbortController().signal, true)).resolves.toEqual({
    kind: 'privateSpace',
  });
  expect(ensureDefaultMeetingDatabase).not.toHaveBeenCalled();
});

it('provisions only when filing and reads back the winning destination with Grid support', async () => {
  jest.mocked(getServerInfoSnapshot).mockReturnValue({
    status: 'available',
    info: { enable_page_history: false, supports_meeting_grid: true },
  });
  const signal = new AbortController().signal;
  const disabled = { mode: 'disabled' as const };

  jest.mocked(getMeetingPolicy).mockResolvedValue(disabled);
  await loadMeetingDestination(event, signal);
  expect(ensureDefaultMeetingDatabase).not.toHaveBeenCalled();
  jest.mocked(getMeetingSettings).mockResolvedValueOnce({
    revision: 'one',
    preferences: {
      ...defaults,
      filingRules: [
        {
          connectionId: event.connectionId,
          seriesId: event.seriesId,
          title: 'test',
          destination: { kind: 'privateSpace' },
        },
      ],
    },
  });
  await expect(loadMeetingDestination(event, signal, true)).resolves.toEqual({ kind: 'privateSpace' });
  expect(ensureDefaultMeetingDatabase).not.toHaveBeenCalled();
  jest
    .mocked(getMeetingSettings)
    .mockResolvedValueOnce({ revision: null, preferences: defaults })
    .mockResolvedValueOnce({
      revision: 'new',
      preferences: { ...defaults, defaultDestination: tab },
    });
  await expect(loadMeetingDestination(event, signal, true)).resolves.toEqual(tab);
  expect(ensureDefaultMeetingDatabase).toHaveBeenCalledWith(event.workspaceId, signal);

  jest
    .mocked(getMeetingPolicy)
    .mockResolvedValueOnce(disabled)
    .mockResolvedValueOnce({ ...database, required_for_all: true });
  await expect(loadMeetingDestination(event, signal, true)).resolves.toMatchObject({ id: viewId, databaseId });
  expect(ensureDefaultMeetingDatabase).toHaveBeenCalledTimes(2);
  jest.mocked(ensureDefaultMeetingDatabase).mockRejectedValueOnce(new Error('Setup unavailable'));
  await expect(loadMeetingDestination(event, signal, true)).rejects.toThrow('Setup unavailable');
});

it('files ad hoc notes in the opened Grid unless a mandatory workspace rule applies', async () => {
  const signal = new AbortController().signal;
  const grid = { ...tab, id: 'private-tab', databaseId: 'private-db' };
  const request = { workspaceId: 'workspace', start: 123, attendees: [] as [], grid };

  await expect(loadMeetingDestination(request, signal, true)).resolves.toEqual(grid);
  jest.mocked(getMeetingPolicy).mockResolvedValueOnce({ ...database, required_for_all: true });
  await expect(loadMeetingDestination(request, signal)).resolves.toMatchObject({ id: viewId, databaseId });
  expect(getMeetingSettings).not.toHaveBeenCalled();
  expect(ensureDefaultMeetingDatabase).not.toHaveBeenCalled();
});
