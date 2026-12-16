import { act, renderHook } from '@testing-library/react';
import * as Y from 'yjs';

import { useDatabase } from '@/application/database-yjs/context';
import { YDatabase, YjsDatabaseKey, YjsEditorKey } from '@/application/types';

import { useDatabaseRowTemplates, useHasDatabaseRowTemplates } from '../hooks';
import * as store from '../store';
import { DATABASE_ROW_TEMPLATES_KEY } from '../types';

jest.mock('@/application/database-yjs/context', () => ({ useDatabase: jest.fn() }));

test('a mounted page reuses archived templates until their source changes and releases listeners on close', () => {
  const doc = new Y.Doc();
  const database = new Y.Map() as YDatabase;

  doc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  jest.mocked(useDatabase).mockReturnValue(database);
  const templates = new store.DatabaseRowTemplateStore(database);

  templates.upsert({
    templateId: 'notes',
    name: 'Notes',
    docViewId: 'document',
    isDocumentEmpty: true,
    createdAtMs: 1,
    updatedAtMs: 1,
    embeddedDatabases: [],
    defaultCells: {},
  });
  const snapshot = jest.spyOn(store, 'getDatabaseRowTemplateSnapshot');
  const { result, rerender, unmount } = renderHook((id: string) => useDatabaseRowTemplates(true, id), {
    initialProps: 'a',
  });

  try {
    snapshot.mockClear();
    act(() => {
      database.get(YjsDatabaseKey.metas).set('unrelated', 'value');
    });
    rerender('a');
    expect(snapshot).not.toHaveBeenCalled();
    act(() => {
      templates.setViewDefault('a', 'notes');
    });
    expect(snapshot).toHaveBeenCalled();
    expect(result.current.defaultTemplateId).toBe('notes');
    rerender('b');
    expect(result.current.defaultTemplateId).toBeUndefined();
    act(() => {
      templates.setDefault('notes');
    });
    expect(result.current.defaultTemplateId).toBe('notes');
    unmount();
    snapshot.mockClear();
    templates.delete('notes');
    expect(snapshot).not.toHaveBeenCalled();
  } finally {
    snapshot.mockRestore();
    doc.destroy();
  }
});

test('closed Apply tracks live, deleted and legacy templates without reading full snapshots', () => {
  const doc = new Y.Doc();
  const database = new Y.Map() as YDatabase;
  doc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  jest.mocked(useDatabase).mockReturnValue(database);
  const snapshot = jest.spyOn(store, 'getDatabaseRowTemplateSnapshot');
  const { result, unmount } = renderHook(() => useHasDatabaseRowTemplates(true));
  const templates = new store.DatabaseRowTemplateStore(database);
  try {
    expect(result.current).toBe(false);
    act(() => {
      templates.upsert({
        templateId: 'notes',
        name: 'Notes',
        docViewId: 'document',
        isDocumentEmpty: true,
        createdAtMs: 1,
        updatedAtMs: 1,
        embeddedDatabases: [],
        defaultCells: {},
      });
    });
    expect(result.current).toBe(true);
    const metas = database.get(YjsDatabaseKey.metas);
    const projection = metas.get(DATABASE_ROW_TEMPLATES_KEY);
    act(() => {
      templates.delete('notes');
    });
    expect(result.current).toBe(false);
    act(() => {
      metas.set(DATABASE_ROW_TEMPLATES_KEY, projection);
    });
    expect(result.current).toBe(true);
    act(() => {
      metas.set(DATABASE_ROW_TEMPLATES_KEY, '[]');
    });
    expect(result.current).toBe(false);
    expect(snapshot).not.toHaveBeenCalled();
  } finally {
    unmount();
    snapshot.mockRestore();
    doc.destroy();
  }
});
