/** A clear text for the person who sets it up. It must not contain a secret. */
export class ServiceError extends Error {}

/** Calls the API of Zoom or Google and reads its JSON. */
export async function callService(
  service: string,
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string | URLSearchParams },
): Promise<{ status: number; ok: boolean; data: Record<string, unknown> }> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
    text = await response.text();
  } catch {
    throw new ServiceError(`${service} cannot be reached`);
  }
  let data: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object') data = parsed as Record<string, unknown>;
  } catch {
    // Not JSON. The status says enough.
  }
  return { status: response.status, ok: response.ok, data };
}

export const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');
