import { v5 as uuidv5 } from 'uuid';

import { executeAPIRequest, getAxios } from '@/application/services/js-services/http/core';
import { isTokenSessionCurrent, type TokenSessionWitness } from '@/application/session/token';

interface MoveDatabaseRowResult {
  row_id: string;
  document_id: string;
  database_id: string;
  view_id: string;
  added_field_ids: string[];
  omitted_field_ids: string[];
}

// Move the existing row and its document in one Cloud transaction. A move must
// never fall back to creating a copy and deleting the source on older servers.
export async function moveDatabaseRow(
  workspaceId: string,
  source: { databaseId: string; rowId: string },
  destination: { databaseId: string; id: string },
  session: TokenSessionWitness,
  signal: AbortSignal
) {
  if (source.databaseId === destination.databaseId) throw new Error('Cannot move a row within the same database');
  const database = encodeURIComponent(source.databaseId);
  const row = encodeURIComponent(source.rowId);
  const path = `/api/workspace/${encodeURIComponent(workspaceId)}/v2/database/${database}/row/${row}/move`;
  const result = await executeAPIRequest<MoveDatabaseRowResult>(
    () =>
      getAxios()?.post(
        path,
        {
          destination_database_id: destination.databaseId,
          destination_view_id: destination.id,
          missing_properties: 'add',
        },
        { authSessionWitness: session, skipTransportRetry: true, timeout: 30_000, signal }
      ),
    { suppressResponseDataLogging: true }
  );

  if (signal.aborted || !isTokenSessionCurrent(session)) throw new DOMException('Request superseded', 'AbortError');
  if (
    result?.row_id !== source.rowId ||
    result.document_id !== uuidv5('document_id', source.rowId) ||
    result.database_id !== destination.databaseId ||
    result.view_id !== destination.id ||
    !Array.isArray(result.omitted_field_ids)
  )
    throw new Error('Invalid database row move response');
  return result;
}
