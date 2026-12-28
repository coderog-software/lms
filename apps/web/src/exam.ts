import { type AnswerValue, SAVE_EVERY_SECONDS, type Saved, type Work } from '@coderog/contracts';
import { ApiError } from './api';

type Given = { value: AnswerValue; at: number };
export type SaveState =
  /** Everything has arrived. */
  | 'saved'
  /** Something is on its way or will be soon. */
  | 'waiting'
  | 'offline'
  /** The server takes no more answers, and some of mine did not arrive in time. */
  | 'too_late';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

interface Options {
  id: string;
  send: (work: Work) => Promise<Saved>;
  onState: (state: SaveState) => void;
  /** The time can become longer during the exam. */
  onSaved?: (saved: Saved) => void;
  storage?: Store;
  /** The clock of the server, in milliseconds. */
  now?: () => number;
  random?: () => number;
}

/** Some browsers do not even let a page look at it. */
function deviceStorage(): Store {
  try {
    return localStorage;
  } catch {
    return { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
  }
}

/** Keeps requests well below the limit of the server, which is one megabyte. */
const MAX_CHARACTERS = 250_000;
const LONGEST_PAUSE = 30_000;

/**
 * Saves the answers of an exam. Each answer stays on the device until the server has confirmed it,
 * so neither a lost connection nor a closed page loses anything. Saves are bundled and spread over
 * time, because thousands of students can take the same exam.
 */
export class AnswerSaver {
  private readonly pending: Map<string, Given>;
  private readonly options: Required<Options>;
  private readonly key: string;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sending: Promise<void> | null = null;
  private failures = 0;
  private closed = false;
  private last = 0;

  constructor(options: Options) {
    this.options = {
      storage: options.storage ?? deviceStorage(),
      now: Date.now,
      random: Math.random,
      onSaved: () => undefined,
      ...options,
    };
    this.key = `answers:${options.id}`;
    this.pending = this.read();
  }

  /** Answers that the server may not have yet. They are newer than what it sent. */
  get unsaved(): ReadonlyMap<string, Given> {
    return this.pending;
  }

  /** Sends what an earlier visit left behind. */
  resume(): void {
    if (this.pending.size === 0) return;
    this.options.onState('waiting');
    this.schedule(0);
  }

  set(questionId: string, value: AnswerValue): void {
    // Later answers must have a later time, also when the clock is corrected in between.
    this.last = Math.max(this.last + 1, Math.floor(this.options.now()));
    this.pending.set(questionId, { value, at: this.last });
    this.keep();
    if (this.closed) return;
    if (this.failures === 0) this.options.onState('waiting');
    if (this.timer === undefined && !this.sending) {
      this.schedule(SAVE_EVERY_SECONDS * 1000 * (0.5 + this.options.random()));
    }
  }

  /** Sends everything now. Fails when that is not possible. */
  async flush(): Promise<void> {
    while (this.pending.size > 0) {
      if (this.closed) throw new ApiError('time_over');
      await (this.sending ?? this.deliver());
    }
  }

  /** For when the connection comes back, or the page is about to go away. */
  nudge(): void {
    if (this.pending.size > 0 && !this.closed && !this.sending) this.schedule(0);
  }

  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule(delay: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.deliver().catch(() => undefined), delay);
  }

  private deliver(): Promise<void> {
    this.stop();
    this.sending = this.sendBatch().finally(() => {
      this.sending = null;
      if (this.closed || this.pending.size === 0 || this.timer !== undefined) return;
      const pause = this.failures
        ? Math.min(LONGEST_PAUSE, 1000 * 2 ** this.failures)
        : SAVE_EVERY_SECONDS * 1000;
      this.schedule(pause * (0.5 + this.options.random()));
    });
    return this.sending;
  }

  private async sendBatch(): Promise<void> {
    const batch = this.batch();
    if (batch.length === 0) return;
    const { send, onState, onSaved } = this.options;
    try {
      const saved = await send({
        answers: batch.map(([questionId, given]) => ({ questionId, ...given })),
      });
      this.failures = 0;
      this.forget(batch);
      onState(this.pending.size > 0 ? 'waiting' : 'saved');
      onSaved(saved);
    } catch (error) {
      const code = error instanceof ApiError ? error.code : 'unknown';
      if (code === 'time_over' || code === 'handed_in_already') {
        this.closed = true;
        onState('too_late');
      } else if (code === 'wrong_answer_kind' || code === 'invalid_input') {
        // Sending it again would never help, and it must not hold up the other answers.
        this.forget(batch);
      } else {
        this.failures += 1;
        onState('offline');
      }
      throw error;
    }
  }

  private batch(): [string, Given][] {
    let characters = 0;
    return [...this.pending].filter(([, { value }], index) => {
      characters += typeof value === 'string' ? value.length : 20;
      return index === 0 || characters <= MAX_CHARACTERS;
    });
  }

  /** What was changed again in the meantime stays. */
  private forget(batch: [string, Given][]): void {
    for (const [id, { at }] of batch) if (this.pending.get(id)?.at === at) this.pending.delete(id);
    this.keep();
  }

  private keep(): void {
    const { storage } = this.options;
    try {
      if (this.pending.size === 0) storage.removeItem(this.key);
      else storage.setItem(this.key, JSON.stringify([...this.pending]));
    } catch {
      // A full or forbidden storage must not stop the exam. The answers are still sent.
    }
  }

  private read(): Map<string, Given> {
    try {
      const text = this.options.storage.getItem(this.key);
      return new Map(text ? (JSON.parse(text) as [string, Given][]) : []);
    } catch {
      return new Map();
    }
  }
}

/** A clock that follows the server's, also when the one of the device is wrong or is changed. */
export class ServerClock {
  private offset = 0;

  constructor(serverTime: string) {
    this.set(serverTime);
  }

  set(serverTime: string): void {
    this.offset = Date.parse(serverTime) - performance.now();
  }

  readonly now = (): number => this.offset + performance.now();
}

/** Hours, minutes and seconds, such as 1:05:09. */
export function countdown(milliseconds: number): string {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  const [first = 0, ...rest] = parts[0] ? parts : parts.slice(1);
  return [first, ...rest.map((part) => String(part).padStart(2, '0'))].join(':');
}
