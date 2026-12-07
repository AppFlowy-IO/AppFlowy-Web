import axios, { InternalAxiosRequestConfig } from 'axios';

import { resolveLocalApiBaseURL } from '@/application/services/js-services/http/local-dev-origins';
import { isTokenSessionCurrent } from '@/application/session/token';
import { getCloudBaseURL } from '@/utils/cloud-base-url';

/** Editors without an injected API client use this deployment's backend. */
export function createInitialInstance() {
  return axios.create({
    baseURL: resolveLocalApiBaseURL(getCloudBaseURL()),
    headers: {
      'Content-Type': 'application/json',
    },
  });
}

export function getAccessToken() {
  const token = localStorage.getItem('token');

  if(!token) {
    return null;
  }

  const parsedToken = JSON.parse(token);

  return parsedToken.access_token;
}

export function requestInterceptor(config: InternalAxiosRequestConfig) {
  if (config.authSessionWitness && !isTokenSessionCurrent(config.authSessionWitness)) {
    throw new Error('Request session changed');
  }

  const access_token = getAccessToken();

  if(access_token) {
    Object.assign(config.headers, {
      Authorization: `Bearer ${access_token}`,
    });
  }

  return config;
}

export function readableStreamToAsyncIterator(reader: ReadableStreamDefaultReader<Uint8Array>) {
  return {
    async * [Symbol.asyncIterator]() {
      try {
        while(true) {
          const { done, value } = await reader.read();

          if(done) return;
          yield value;
        }
      } finally {
        reader.releaseLock();
      }
    },
  };
}