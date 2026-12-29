import axios, { AxiosResponse } from 'axios';

import { ERROR_CODE } from '@/application/constants';

import { APIResponse, executeAPIRequest } from './core';

export interface RetryLaterOptions {
  /** How many times the request is sent in all. */
  attempts: number;
  /** The longest wait between two attempts. */
  maxDelayMs?: number;
}

/**
 * Send a request again while the server answers it with RetryLater: it did nothing and will
 * accept the same request shortly. The first wait is 100 ms and each one is twice the last.
 * Any other failure, an ambiguous transport outcome among them, is returned at once.
 */
export async function executeRetryLaterRequest<T>(
  request: () => Promise<AxiosResponse<APIResponse<T>> | undefined> | undefined,
  { attempts, maxDelayMs = Number.POSITIVE_INFINITY }: RetryLaterOptions
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    let retryLater = false;

    try {
      return await executeAPIRequest<T>(async () => {
        try {
          const response = await request();

          retryLater = response?.data?.code === ERROR_CODE.RETRY_LATER;
          return response;
        } catch (error) {
          retryLater =
            axios.isAxiosError<APIResponse>(error) && error.response?.data?.code === ERROR_CODE.RETRY_LATER;
          throw error;
        }
      });
    } catch (error) {
      if (!retryLater || attempt + 1 >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, Math.min(100 * 2 ** attempt, maxDelayMs)));
    }
  }
}
