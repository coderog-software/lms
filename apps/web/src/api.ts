import type { Problem } from '@coderog/contracts';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly retryAfterSeconds?: number,
    /** What another service said, in its own words. */
    readonly detail?: string,
  ) {
    super(code);
  }
}

/** Fired when the server says nobody is signed in, for example after the session ended. */
export const SIGNED_OUT = 'coderog:signed-out';

/** The platform's own site has its API in a folder of its own. */
let prefix = '';
export const setApiPrefix = (value: string) => {
  prefix = value;
};

/** Calls the API on this site's own address. Throws an ApiError that the interface can explain. */
export async function api<T = void>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  /** A file goes out as it is, anything else as JSON. */
  body?: object,
  signal?: AbortSignal,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/v1${prefix}${path}`, {
      method,
      ...(signal ? { signal } : {}),
      ...(body instanceof File
        ? { headers: { 'content-type': body.type }, body }
        : body
          ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
          : {}),
    });
  } catch {
    throw new ApiError('offline');
  }
  if (!response.ok) await refuse(response);
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

async function refuse(response: Response): Promise<never> {
  const problem = (await response.json().catch(() => null)) as Problem | null;
  const code = problem?.code ?? 'unknown';
  if (code === 'not_signed_in') window.dispatchEvent(new Event(SIGNED_OUT));
  const detail = code === 'service_failed' ? problem?.title : undefined;
  throw new ApiError(code, problem?.retryAfterSeconds, detail);
}

/** Saves a file from the API. A plain link would show its errors as raw text. */
export async function download(path: string): Promise<void> {
  const response = await fetch(`/api/v1${prefix}${path}`).catch(() => {
    throw new ApiError('offline');
  });
  if (!response.ok) await refuse(response);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await response.blob());
  const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '');
  link.download = name?.[1] ?? 'export.csv';
  link.click();
  // Some browsers start to read it only after this.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
