import * as Y from 'yjs';

import {
  resolvedRollupSourceType,
  resolvedRollupTarget,
  subscribeRollupTarget,
} from '@/application/database-yjs/rollup/filter';
import { loadRollupTarget } from '@/application/database-yjs/rollup/target';
import { YDoc, YjsDatabaseKey } from '@/application/types';

import { FieldType } from '../database.type';

import { databaseDoc, databaseIn, NOT_FOUND, propertiesOf } from './database-documents';

const properties = (rollup: Record<string, unknown> = {}) =>
  propertiesOf({
    project: { type: FieldType.Relation, option: { database_id: 'projects' } },
    due: { type: FieldType.Rollup, option: { relation_field_id: 'project', target_field_id: 'date', ...rollup } },
  });

describe('the property that a rollup collects', () => {
  let projects: YDoc;
  let loadView: jest.Mock<Promise<YDoc | null>, []>;
  const loaders = () => ({ loadView, getViewIdFromDatabaseId: async () => 'view' });

  beforeEach(() => {
    projects = databaseDoc({ fields: { date: { id: 'date', ty: FieldType.DateTime, type_option: {} } } });
    loadView = jest.fn(async () => projects);
  });

  it('is loaded once, and everybody who follows the rollup hears of it', async () => {
    const fields = properties();
    const due = fields.get('due');
    const listener = jest.fn();

    subscribeRollupTarget(due, listener);
    const target = await loadRollupTarget(due, fields, loaders());

    expect(target).toBe(databaseIn(projects).get(YjsDatabaseKey.fields).get('date'));
    expect(resolvedRollupTarget(due)).toBe(target);
    expect(listener).toHaveBeenCalledTimes(1);
    await loadRollupTarget(due, fields, loaders());
    expect(loadView).toHaveBeenCalledTimes(1);
  });

  it('is waited for while the related database is still coming', async () => {
    const content = Y.encodeStateAsUpdate(projects);
    const fields = properties();

    projects = new Y.Doc() as YDoc;
    const loading = loadRollupTarget(fields.get('due'), fields, loaders());

    await Promise.resolve();
    Y.applyUpdate(projects, content);
    await expect(loading).resolves.toBeDefined();
  });

  it.each([
    ['has no relation', { relation_field_id: '' }, 0],
    ['has a relation that is gone', { relation_field_id: 'gone' }, 0],
    ['collects no property', { target_field_id: '' }, 0],
    ['collects a property that is gone', { target_field_id: 'gone' }, 1],
  ])('is unknown if the rollup %s', async (_, option, loads) => {
    const fields = properties(option);

    await expect(loadRollupTarget(fields.get('due'), fields, loaders())).resolves.toBeUndefined();
    expect(loadView).toHaveBeenCalledTimes(loads);
  });

  it('is unknown after it was deleted', async () => {
    const fields = properties();
    const due = fields.get('due');

    await loadRollupTarget(due, fields, loaders());
    databaseIn(projects).get(YjsDatabaseKey.fields).delete('date');
    expect(resolvedRollupSourceType(due)).toBeUndefined();
    expect(resolvedRollupTarget(due)).toBeUndefined();
    await expect(loadRollupTarget(due, fields, loaders())).resolves.toBeUndefined();
  });

  it('is known again when that is undone, and everybody hears of it', async () => {
    const fields = properties();
    const due = fields.get('due');
    const related = databaseIn(projects).get(YjsDatabaseKey.fields);
    const history = new Y.UndoManager(related);
    const listener = jest.fn();

    await loadRollupTarget(due, fields, loaders());
    related.delete('date');
    history.undo();
    subscribeRollupTarget(due, listener);
    await loadRollupTarget(due, fields, loaders());
    expect(resolvedRollupSourceType(due)).toBe(FieldType.DateTime);
    expect(resolvedRollupTarget(due)).toBe(related.get('date'));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('is unknown while the related database cannot be opened', async () => {
    const fields = properties();

    loadView.mockRejectedValue(NOT_FOUND.error);
    await expect(loadRollupTarget(fields.get('due'), fields, loaders())).resolves.toBeUndefined();
    expect(resolvedRollupTarget(fields.get('due'))).toBeUndefined();
  });
});
