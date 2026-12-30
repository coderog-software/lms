import { connect } from 'node:net';
import type { Readable } from 'node:stream';

/** Every upload starts with a question, so nobody sends a large file for nothing. */
const HELLO_MS = 5000;
/** The scanner may work on one file for two minutes, and pauses while it loads new definitions. */
const SCAN_MS = 180_000;

/** The scanner works, but cannot look at all of this file. */
export class UncheckableError extends Error {}

/** Talks to clamd, the server of ClamAV. */
export class VirusScanner {
  private readonly host: string;
  private readonly port: number;

  constructor(address: string) {
    const { hostname, port } = new URL(`tcp://${address}`);
    this.host = hostname.replace(/^\[|\]$/g, '');
    this.port = Number(port);
  }

  /** Throws when the scanner does not answer. */
  async check(): Promise<void> {
    const answer = await this.ask([Buffer.from('zPING\0')], HELLO_MS);
    if (answer !== 'PONG') throw new Error(`The virus scanner answered: ${answer}`);
  }

  /** The name of the virus, or null. Throws when the file could not be checked. */
  async scan(content: Readable): Promise<string | null> {
    const answer = await this.ask(frames(content), SCAN_MS);
    if (answer === 'stream: OK') return null;
    const virus = /^stream: (.+) FOUND$/.exec(answer)?.[1];
    // The settings of the scanner limit the size, the time and the number of files in an archive.
    if (virus?.startsWith('Heuristics.Limits.Exceeded') || answer.includes('size limit exceeded')) {
      throw new UncheckableError(answer);
    }
    if (virus) return virus;
    throw new Error(`The virus scanner answered: ${answer}`);
  }

  private async ask(
    question: Iterable<Buffer> | AsyncIterable<Buffer>,
    silenceMs: number,
  ): Promise<string> {
    const socket = connect({ host: this.host, port: this.port });
    socket.setTimeout(silenceMs, () =>
      socket.destroy(new Error('The virus scanner did not answer in time')),
    );
    let answer = '';
    let failure: Error | undefined;
    socket.setEncoding('utf8').on('data', (part: string) => (answer += part));
    socket.on('error', (error) => (failure ??= error));
    // It closes the connection after its answer.
    const closed = new Promise<void>((resolve) => socket.once('close', () => resolve()));
    const send = async () => {
      for await (const part of question) {
        // It can answer before it has read everything.
        if (!socket.writable) return;
        if (!socket.write(part)) {
          await Promise.race([new Promise((resolve) => socket.once('drain', resolve)), closed]);
        }
      }
    };
    void send().catch((error: unknown) => {
      failure ??= error as Error;
      socket.destroy();
    });
    await closed;
    if (answer.endsWith('\0')) return answer.slice(0, -1);
    throw failure ?? new Error('The virus scanner hung up');
  }
}

/** Each part goes out behind its length, and a length of zero ends the file. */
async function* frames(content: Readable): AsyncGenerator<Buffer> {
  yield Buffer.from('zINSTREAM\0');
  for await (const part of content as AsyncIterable<Buffer>) {
    if (part.length === 0) continue;
    yield lengthOf(part.length);
    yield part;
  }
  yield lengthOf(0);
}

function lengthOf(bytes: number): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes);
  return length;
}
