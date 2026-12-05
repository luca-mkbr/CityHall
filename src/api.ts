import type { ApiErrorResponse } from './contract';

export class RequestError extends Error {
  constructor(public response: ApiErrorResponse) {
    super(response.error);
  }
}

export async function request<T>(path: string, body?: object): Promise<T> {
  const response = await fetch('/api/' + path, body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : undefined);
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) {
    if (payload && typeof payload.error === 'string' && typeof payload.stage === 'string') {
      throw new RequestError(payload);
    }
    throw new Error('The API returned an unexpected response (HTTP ' + response.status + '). Check the Express server on port 3001.');
  }
  return payload as T;
}
