import type { Problem } from '@coderog/contracts';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(code);
  }
}

/** Fired when the server says nobody is signed in, for example after the session ended. */
export const SIGNED_OUT = 'coderog:signed-out';

/** Calls the API on this site's own address. Throws an ApiError that the interface can explain. */
export async function api<T = void>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: object,
  signal?: AbortSignal,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      ...(signal ? { signal } : {}),
      ...(body
        ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
        : {}),
    });
  } catch {
    throw new ApiError('offline');
  }
  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as Problem | null;
    const code = problem?.code ?? 'unknown';
    if (code === 'not_signed_in') window.dispatchEvent(new Event(SIGNED_OUT));
    throw new ApiError(code, problem?.retryAfterSeconds);
  }
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}
