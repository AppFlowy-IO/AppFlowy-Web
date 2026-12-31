import { v4 as uuid, v5 as uuidv5 } from 'uuid';

import { executeAPIRequest, getAxios } from '@/application/services/js-services/http/core';
import { captureTokenSession, isTokenSessionCurrent } from '@/application/session/token';

import { moveDatabaseRow } from '../move-database-row-api';

jest.mock('@/application/services/js-services/http/core', () => ({
  getAxios: jest.fn(),
  executeAPIRequest: jest.fn((make: () => Promise<unknown>) => make()),
}));
jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => ({ generation: 1, userId: 'account' }),
  isTokenSessionCurrent: jest.fn(() => true),
}));

const workspace = uuid();
const source = { rowId: uuid(), databaseId: uuid() };
const destination = { databaseId: uuid(), id: uuid() };
const session = captureTokenSession();
const { signal } = new AbortController();
const result = {
  row_id: source.rowId,
  document_id: uuidv5('document_id', source.rowId),
  database_id: destination.databaseId,
  view_id: destination.id,
  added_field_ids: ['deadline'],
  omitted_field_ids: ['previous-meetings', 'follow-up-meetings'],
};
const post = jest.fn();
const run = () => moveDatabaseRow(workspace, source, destination, session, signal);

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getAxios).mockReturnValue({ post } as unknown as ReturnType<typeof getAxios>);
});

it('moves one row using add and the concrete destination tab under the current session', async () => {
  post.mockResolvedValueOnce(result);
  await expect(run()).resolves.toEqual(result);
  expect(executeAPIRequest).toHaveBeenCalledWith(expect.any(Function), { suppressResponseDataLogging: true });
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith(
    `/api/workspace/${workspace}/v2/database/${source.databaseId}/row/${source.rowId}/move`,
    { destination_database_id: destination.databaseId, destination_view_id: destination.id, missing_properties: 'add' },
    expect.objectContaining({ authSessionWitness: session, skipTransportRetry: true, signal })
  );
});

it.each(['row_id', 'document_id', 'database_id', 'view_id'])(
  'rejects a move response with a different %s',
  async (id) => {
    post.mockResolvedValueOnce({ ...result, [id]: uuid() });
    await expect(run()).rejects.toThrow('Invalid database row move response');
  }
);

it('discards results for a superseded login', async () => {
  post.mockResolvedValueOnce(result);
  jest.mocked(isTokenSessionCurrent).mockReturnValueOnce(false);
  await expect(run()).rejects.toMatchObject({ name: 'AbortError' });
});

it('never posts to another tab of the same database', async () => {
  const same = { ...destination, databaseId: source.databaseId };

  await expect(moveDatabaseRow(workspace, source, same, session, signal)).rejects.toThrow('same database');
  expect(post).not.toHaveBeenCalled();
});
