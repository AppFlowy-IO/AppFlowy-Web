import EventEmitter from 'events';

import { act, fireEvent, render, screen } from '@testing-library/react';

import translations from '@/@types/translations/en.json';
import { APP_EVENTS } from '@/application/constants';
import { getPageRestoreReason, type PageRestoreReason } from '@/application/services/js-services/http/collab-api';
import { Types, type YDocWithMeta } from '@/application/types';
import { rememberLoadedDocumentVersion } from '@/application/view-loader/loaded-document-version';

import { PageRestoreNotice } from '../PageRestoreNotice';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => translations.versionHistory[key.split('.')[1] as keyof typeof translations.versionHistory],
  }),
}));
jest.mock('@/application/services/js-services/http/collab-api', () => ({ getPageRestoreReason: jest.fn() }));

const workspaceId = '11111111-1111-4111-8111-111111111111';
const objectId = '22222222-2222-4222-8222-222222222222';
const version = '33333333-3333-4333-8333-333333333333';
const lookup = jest.mocked(getPageRestoreReason);

function setup() {
  const events = new EventEmitter();
  const page = (viewId: string) => (
    <PageRestoreNotice workspaceId={workspaceId} viewId={viewId} eventEmitter={events} doc={openedDoc()} />
  );
  const { rerender } = render(page('a'));
  const reset = (viewId: string, options: { type?: Types; version?: string; local?: boolean } = {}) => {
    act(() => {
      events.emit(APP_EVENTS.COLLAB_DOC_RESET, {
        objectId,
        viewId,
        isExternalRevert: !options.local,
        doc: { _collabType: options.type ?? Types.Document, version: options.version ?? version },
      });
    });
  };

  return { reset, goTo: (viewId: string) => rerender(page(viewId)) };
}

beforeEach(() => {
  lookup.mockReset();
  localStorage.clear();
});

function openedDoc(branch?: string) {
  return { guid: objectId, view_id: 'a', version: branch, _collabType: Types.Document } as YDocWithMeta;
}

function openPage(doc: YDocWithMeta, events = new EventEmitter(), userId = 'alice') {
  return <PageRestoreNotice workspaceId={workspaceId} viewId='a' eventEmitter={events} userId={userId} doc={doc} />;
}

it('shows a confirmed repair on the first HTTP load even if sync never resets the document', async () => {
  const doc = openedDoc();

  rememberLoadedDocumentVersion(doc, workspaceId, 'a', version);
  lookup.mockResolvedValue('repair');
  render(openPage(doc));
  await screen.findByRole('dialog', { name: 'Page Repaired' });
  expect(lookup).toHaveBeenCalledWith(workspaceId, objectId, version, expect.any(AbortSignal));
  expect(doc.version).toBeUndefined();
});

it('reopens a cached repair until acknowledged, once per user and version', async () => {
  lookup.mockResolvedValue('repair');
  const first = render(openPage(openedDoc(version)));

  await screen.findByRole('dialog', { name: 'Page Repaired' });
  first.unmount();
  const second = render(openPage(openedDoc(version)));

  fireEvent.click(await screen.findByRole('button', { name: 'Got it' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  second.unmount();
  const { rerender } = render(openPage(openedDoc(version)));

  expect(lookup).toHaveBeenCalledTimes(2);
  rerender(openPage(openedDoc(version), new EventEmitter(), 'bob'));
  await screen.findByRole('dialog', { name: 'Page Repaired' });
  rerender(openPage(openedDoc('44444444-4444-7444-8444-444444444444')));
  await screen.findByRole('dialog', { name: 'Page Repaired' });
  expect(lookup).toHaveBeenCalledTimes(4);
});

it.each(['history', 'unknown', 'unavailable'] as const)('keeps a normal open quiet for %s', async (reason) => {
  if (reason === 'unavailable') lookup.mockRejectedValue(new Error('older server'));
  else lookup.mockResolvedValue(reason);
  await act(async () => { render(openPage(openedDoc(version))); });
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('skips unversioned documents, database collabs and invalid versions on open', () => {
  const { rerender } = render(openPage(openedDoc()));

  rerender(openPage(openedDoc('00000000-0000-0000-0000-000000000000')));
  rerender(openPage(openedDoc('bad-version')));
  const database = openedDoc(version);

  database._collabType = Types.Database;
  rerender(openPage(database));
  expect(lookup).not.toHaveBeenCalled();
});

it('ignores late repair answers when the user leaves the document', async () => {
  let finish!: (reason: PageRestoreReason) => void;

  lookup.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  const { rerender } = render(openPage(openedDoc(version)));
  const signal = lookup.mock.calls[0][3];

  rerender(openPage(openedDoc()));
  expect(signal.aborted).toBe(true);
  await act(async () => finish('repair'));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('deduplicates the matching sync repair but still shows a later history restore to that version', async () => {
  const events = new EventEmitter();
  const reset = () => act(() => {
    events.emit(APP_EVENTS.COLLAB_DOC_RESET, { objectId, viewId: 'a', isExternalRevert: true, doc: openedDoc(version) });
  });

  lookup.mockResolvedValue('repair');
  render(openPage(openedDoc(version), events));
  fireEvent.click(await screen.findByRole('button', { name: 'Got it' }));
  await act(async () => { reset(); });
  expect(screen.queryByRole('dialog')).toBeNull();
  lookup.mockResolvedValue('history');
  reset();
  await screen.findByRole('dialog', { name: 'Page Restored' });
});

it('keeps a confirmed repair visible while matching sync checks for a later history restore', async () => {
  const events = new EventEmitter();
  const initial = openedDoc();
  const replacement = openedDoc(version);
  let finish!: (reason: PageRestoreReason) => void;

  rememberLoadedDocumentVersion(initial, workspaceId, 'a', version);
  lookup.mockResolvedValueOnce('repair').mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const { rerender } = render(openPage(initial, events));
  const dialog = await screen.findByRole('dialog', { name: 'Page Repaired' });

  act(() => {
    events.emit(APP_EVENTS.COLLAB_DOC_RESET, { objectId, viewId: 'a', isExternalRevert: true, doc: replacement });
    rerender(openPage(replacement, events));
  });
  expect(screen.getByRole('dialog', { name: 'Page Repaired' })).toBe(dialog);
  expect(lookup).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  await act(async () => finish('history'));
  expect(screen.getByRole('dialog', { name: 'Page Restored' })).toBeTruthy();
});

it('prefers the opened snapshot when a queued background reset targets a previous version', async () => {
  const events = new EventEmitter();
  const newVersion = '44444444-4444-7444-8444-444444444444';
  const { rerender } = render(
    <PageRestoreNotice workspaceId={workspaceId} userId='alice' viewId='b' eventEmitter={events} />
  );

  lookup.mockImplementation(async (_, __, target) => (target === newVersion ? 'repair' : 'unknown'));
  act(() => {
    events.emit(APP_EVENTS.COLLAB_DOC_RESET, { objectId, viewId: 'a', isExternalRevert: true, doc: openedDoc(version) });
  });
  rerender(<PageRestoreNotice workspaceId={workspaceId} userId='alice' viewId='a' eventEmitter={events} />);
  expect(lookup).not.toHaveBeenCalled();
  rerender(openPage(openedDoc(newVersion), events));
  await screen.findByRole('dialog', { name: 'Page Repaired' });
  expect(lookup.mock.calls.map((call) => call[2])).toEqual([newVersion]);
});

it('skips the replacement document from a local history restore', async () => {
  const events = new EventEmitter();
  const replacement = openedDoc(version);
  const { rerender } = render(openPage(openedDoc(), events));

  lookup.mockResolvedValue('history');
  await act(async () => {
    events.emit(APP_EVENTS.COLLAB_DOC_RESET, { objectId, viewId: 'a', doc: replacement });
    rerender(openPage(replacement, events));
  });
  expect(lookup).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('remembers multiple dismissed documents when browser storage is blocked', async () => {
  const blocked = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  const other = { ...openedDoc(version), guid: '44444444-4444-7444-8444-444444444444', view_id: 'b' } as YDocWithMeta;

  try {
    lookup.mockResolvedValue('repair');
    const { rerender } = render(openPage(openedDoc(version)));

    fireEvent.click(await screen.findByRole('button', { name: 'Got it' }));
    rerender(
      <PageRestoreNotice workspaceId={workspaceId} userId='alice' viewId='b' doc={other} eventEmitter={new EventEmitter()} />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Got it' }));
    await act(async () => { rerender(openPage(openedDoc(version))); });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(lookup).toHaveBeenCalledTimes(2);
  } finally {
    blocked.mockRestore();
  }
});

it('dismisses an external repair even when the browser blocks storage', async () => {
  const events = new EventEmitter();
  const doc = openedDoc(version);
  const blocked = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });

  try {
    lookup.mockResolvedValue('repair');
    const { rerender } = render(openPage(openedDoc(), events));

    act(() => {
      events.emit(APP_EVENTS.COLLAB_DOC_RESET, { objectId, viewId: 'a', isExternalRevert: true, doc });
      rerender(openPage(doc, events));
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Got it' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(lookup).toHaveBeenCalledTimes(1);
  } finally {
    blocked.mockRestore();
  }
});

it('dismissing an unknown update does not acknowledge a later confirmed repair', async () => {
  const { reset } = setup();

  lookup.mockResolvedValueOnce('unknown').mockResolvedValue('repair');
  reset('a');
  await screen.findByRole('dialog', { name: 'Page Updated' });
  fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
  reset('a');
  await screen.findByRole('dialog', { name: 'Page Repaired' });
});

it('does not carry a confirmed notice over to another account using the same document', async () => {
  const doc = openedDoc(version);
  const events = new EventEmitter();

  lookup.mockResolvedValue('repair');
  const { rerender } = render(openPage(doc, events, 'alice'));

  fireEvent.click(await screen.findByRole('button', { name: 'Got it' }));
  rerender(openPage(doc, events, 'bob'));
  await screen.findByRole('dialog', { name: 'Page Repaired' });
  rerender(openPage(doc, events, 'alice'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(lookup).toHaveBeenCalledTimes(2);
});

it('explains corruption only after a repair is confirmed, then dismisses the notice', async () => {
  lookup.mockResolvedValue('repair');
  const { reset } = setup();

  reset('a');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(lookup).toHaveBeenCalledWith(workspaceId, objectId, version, expect.any(AbortSignal));
  const notice = await screen.findByRole('dialog', { name: 'Page Repaired' });

  expect(notice.textContent).toContain('This page was corrupted');
  expect(notice.textContent).toContain('review and restore them in Version history');
  fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('waits for navigation and ignores a late reply for a different page', async () => {
  const { reset, goTo } = setup();
  let finish!: (reason: PageRestoreReason) => void;

  lookup.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; })).mockResolvedValue('history');
  reset('b');
  expect(lookup).not.toHaveBeenCalled();
  reset('a');
  const signal = lookup.mock.calls[0][3];

  goTo('b');
  expect(signal.aborted).toBe(true);
  await screen.findByRole('dialog', { name: 'Page Restored' });
  await act(async () => finish('repair'));
  expect(screen.getByRole('dialog').textContent).toContain('an earlier version from Version history');
  goTo('a');
  expect(screen.queryByRole('dialog')).toBeNull();
  await screen.findByRole('dialog', { name: 'Page Restored' });
  goTo('b');
  expect(screen.getByRole('dialog', { name: 'Page Restored' })).toBeTruthy();
  expect(lookup).toHaveBeenCalledTimes(3);
});

it('a new reset to the same version supersedes the previous lookup', async () => {
  const { reset } = setup();
  let finish!: (reason: PageRestoreReason) => void;

  lookup.mockResolvedValueOnce('repair').mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  reset('a');
  await screen.findByRole('dialog', { name: 'Page Repaired' });
  reset('a');
  expect(screen.queryByRole('dialog')).toBeNull();
  await act(async () => finish('history'));
  expect(screen.getByRole('dialog', { name: 'Page Restored' })).toBeTruthy();
});

it('keeps local restores and database restores separate', () => {
  const { reset } = setup();

  reset('a', { local: true });
  reset('a', { type: Types.Database });
  reset('a', { type: Types.DatabaseRow });
  expect(lookup).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('cancels the pending notice when the current tab restores a different version', () => {
  const { reset } = setup();

  lookup.mockReturnValueOnce(new Promise(() => undefined));
  reset('a');
  const signal = lookup.mock.calls[0][3];

  reset('a', { local: true });
  expect(signal.aborted).toBe(true);
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it.each(['unknown', 'unavailable', 'invalid version'])('uses neutral wording for %s', async (scenario) => {
  if (scenario === 'unavailable') lookup.mockRejectedValue(new Error('Older server'));
  else lookup.mockResolvedValue('unknown');
  const { reset } = setup();

  reset('a', { version: scenario === 'invalid version' ? '' : version });
  await screen.findByRole('dialog', { name: 'Page Updated' });
  expect(lookup).toHaveBeenCalledTimes(scenario === 'invalid version' ? 0 : 1);
});
