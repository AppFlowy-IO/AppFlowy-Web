import { Node } from 'slate';
import { v5 as uuidv5 } from 'uuid';
import * as Y from 'yjs';

import { createCloudRow, CloudRowCreationIntent } from '@/application/database-yjs/creation/create-row';
import { decodeCreatedRowCollab } from '@/application/database-yjs/creation/encoded-collab';
import { prepareTemplateRowGraph } from '@/application/database-yjs/creation/row-template-graph';
import { getWorkspaceDatabaseCatalog } from '@/application/services/domains/view';
import { traverseBlock } from '@/application/slate-yjs/utils/convert';
import { getDocument } from '@/application/slate-yjs/utils/yjs';
import { AccessLevel, View, ViewLayout, YDoc, YjsEditorKey, YSharedRoot } from '@/application/types';
import type { AppOperationsContextType } from '@/components/app/contexts/AppOperationsContext';

import {
  meetingDestinationForView,
  meetingFilingView,
  resolveMeetingDestination,
  sameMeetingDestination,
} from '../meeting-filing';
import { calendarMeetingPage, fileCalendarMeeting } from '../meeting-page';
import { getMeetingPolicy, getMeetingSettings, MeetingPreferences } from '../meeting-settings';

jest.mock('../meeting-settings', () => ({ getMeetingPolicy: jest.fn(), getMeetingSettings: jest.fn() }));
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
  expect(resolveMeetingDestination({ ...event, connectionId: 'other' }, database, prefs)).toEqual(
    prefs.defaultDestination
  );
  expect(resolveMeetingDestination(event, database, defaults)).toMatchObject({ kind: 'database', databaseId });
  expect(resolveMeetingDestination(event, database, undefined)).toEqual({ kind: 'privateSpace' });
  expect(meetingDestinationForView({ ...target, access_level: AccessLevel.ReadOnly })).toBeUndefined();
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

it('rejects a saved database destination if it is no longer writable', async () => {
  const ops = {
    loadViewMeta: jest.fn().mockResolvedValue({ ...target, access_level: AccessLevel.ReadOnly }),
    loadView: jest.fn(),
    addPage: jest.fn(),
  };

  await expect(
    fileCalendarMeeting(
      ops as unknown as AppOperationsContextType,
      event,
      'private',
      page,
      'Meetings',
      new AbortController().signal
    )
  ).rejects.toThrow('Meeting destination is no longer available');
  expect(ops.loadView).not.toHaveBeenCalled();
  expect(ops.addPage).not.toHaveBeenCalled();
  expect(createCloudRow).not.toHaveBeenCalled();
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

it('publishes one titled row and the real meeting document together, with fresh recording IDs', async () => {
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
    ids.add((meeting as { blockId: string }).blockId);
    published.destroy();
    document.destroy();
    return request.rowId;
  });
  for (let index = 0; index < 2; index++) {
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
    const created = await fileCalendarMeeting(
      ops as unknown as AppOperationsContextType,
      event,
      'private',
      page,
      'Meetings',
      new AbortController().signal
    );

    expect(ops.loadView).toHaveBeenLastCalledWith(viewId, false, false, expect.objectContaining({ databaseId }));
    expect(created.viewId).toBe(viewId);
    expect(created.documentId).toBe(uuidv5('document_id', created.rowId!));
  }
  expect(ids.size).toBe(2);
  expect(ops.addPage).not.toHaveBeenCalled();
  expect(createCloudRow).toHaveBeenCalledTimes(2);
  doc.destroy();
});
