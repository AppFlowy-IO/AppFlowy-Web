import axios from 'axios';

import { readBinaryErrorResponse } from './binary-error';
import { getAxios, handleAPIError } from './core';

export async function getHistoryBytes(url: string, signal?: AbortSignal, params?: Record<string, unknown>): Promise<Uint8Array> {
  const client = getAxios();

  if (!client) throw new Error('API service not initialized');
  try {
    const response = await client.get<ArrayBuffer>(url, { responseType: 'arraybuffer', signal, params });

    // Failed API envelopes must never be interpreted as historical Yjs/protobuf data.
    const apiError = await readBinaryErrorResponse(response);

    if (apiError) throw apiError;

    return new Uint8Array(response.data);
  } catch (error) {
    if (axios.isAxiosError(error) && error.response) {
      const apiError = await readBinaryErrorResponse(error.response);

      if (apiError) throw apiError;
    }

    throw handleAPIError(error);
  }
}
