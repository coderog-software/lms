/** Thrown when a message did not go out. `retry`: it certainly did not, and may work later. */
export class NotSent extends Error {
  constructor(
    message: string,
    readonly retry: boolean,
  ) {
    super(message.slice(0, 300));
  }
}

const NEVER_LEFT = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
]);

/**
 * Calls a service that sends messages. Every message costs money and reaches a person, so after an
 * answer that leaves it open whether it was sent, it is not tried again.
 */
export async function post(
  url: string,
  init: { headers?: Record<string, string>; body: string | URLSearchParams },
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(url, { method: 'POST', ...init, signal: AbortSignal.timeout(20_000) });
    text = await response.text();
  } catch (error) {
    const code = (error as { cause?: { code?: string } }).cause?.code ?? '';
    if (NEVER_LEFT.has(code)) throw new NotSent('The service cannot be reached', true);
    throw new NotSent('The service did not answer, so the message may have arrived or not', false);
  }
  if (response.status === 429) throw new NotSent('The service is busy', true);
  let data: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object') data = parsed as Record<string, unknown>;
  } catch {
    // Not JSON. The status says enough.
  }
  return { ok: response.ok, status: response.status, data };
}

/** What a service says about a problem, in one line. */
export const reason = (status: number, value: unknown): string => {
  const text = typeof value === 'string' ? value : value ? JSON.stringify(value) : '';
  return text ? `${text} (${status})` : `The service answered ${status}`;
};
