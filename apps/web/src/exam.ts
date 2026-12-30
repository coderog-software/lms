import {
  type AnswerValue,
  SAVE_EVERY_SECONDS,
  type Saved,
  type WatchEvent,
  type Work,
} from '@coderog/contracts';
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
const MAX_EVENTS_AT_ONCE = 50;
/** Loading the page again also looks as if the student left for a moment. */
const SHORTEST_ABSENCE = 2;

/**
 * Saves the answers of an exam. Each answer stays on the device until the server has confirmed it,
 * so neither a lost connection nor a closed page loses anything. Saves are bundled and spread over
 * time, because thousands of students can take the same exam.
 */
export class AnswerSaver {
  private readonly pending: Map<string, Given>;
  private readonly options: Required<Options>;
  private events: WatchEvent[] = [];
  /** Since when the student has been away. */
  private left: number | null = null;
  private readonly key: string;
  private readonly eventsKey: string;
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
    this.eventsKey = `events:${options.id}`;
    this.pending = new Map(this.read<[string, Given][]>(this.key) ?? []);
    const seen = this.read<{ events: WatchEvent[]; left: number | null }>(this.eventsKey);
    this.events = seen?.events ?? [];
    this.left = seen?.left ?? null;
  }

  /** Answers that the server may not have yet. They are newer than what it sent. */
  get unsaved(): ReadonlyMap<string, Given> {
    return this.pending;
  }

  /** Sends what an earlier visit left behind. */
  resume(): void {
    this.back();
    if (this.isEmpty) return;
    this.options.onState('waiting');
    this.schedule(0);
  }

  set(questionId: string, value: AnswerValue): void {
    // Later answers must have a later time, also when the clock is corrected in between.
    this.last = Math.max(this.last + 1, Math.floor(this.options.now()));
    this.pending.set(questionId, { value, at: this.last });
    this.keep();
    this.later();
  }

  /** The answer has reached the server in another way. */
  drop(questionId: string): void {
    this.pending.delete(questionId);
    this.keep();
    if (this.isEmpty && !this.closed) this.options.onState('saved');
  }

  /** Something that the teacher wants to know of. */
  note(kind: WatchEvent['kind'], at = this.options.now(), seconds = 0): void {
    this.events.push({ kind, at: Math.floor(at), seconds });
    this.keepEvents();
    this.later();
  }

  /** The student went to another page or program. The page may never come back. */
  leave(): void {
    this.left ??= this.options.now();
    this.keepEvents();
  }

  back(): void {
    if (this.left === null) return;
    const { left } = this;
    const seconds = Math.round((this.options.now() - left) / 1000);
    this.left = null;
    if (seconds >= SHORTEST_ABSENCE) this.note('left', left, Math.min(seconds, 86_400));
    else this.keepEvents();
  }

  private get isEmpty(): boolean {
    return this.pending.size === 0 && this.events.length === 0;
  }

  private later(): void {
    if (this.closed) return;
    if (this.failures === 0) this.options.onState('waiting');
    if (this.timer === undefined && !this.sending) {
      this.schedule(SAVE_EVERY_SECONDS * 1000 * (0.5 + this.options.random()));
    }
  }

  /** Sends everything now. Fails when that is not possible. */
  async flush(): Promise<void> {
    while (!this.isEmpty) {
      if (this.closed) throw new ApiError('time_over');
      await (this.sending ?? this.deliver());
    }
  }

  /** For when the connection comes back, or the page is about to go away. */
  nudge(): void {
    if (!this.isEmpty && !this.closed && !this.sending) this.schedule(0);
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
      if (this.closed || this.isEmpty || this.timer !== undefined) return;
      const pause = this.failures
        ? Math.min(LONGEST_PAUSE, 1000 * 2 ** this.failures)
        : SAVE_EVERY_SECONDS * 1000;
      this.schedule(pause * (0.5 + this.options.random()));
    });
    return this.sending;
  }

  private async sendBatch(): Promise<void> {
    const batch = this.batch();
    const events = this.events.slice(0, MAX_EVENTS_AT_ONCE);
    if (batch.length === 0 && events.length === 0) return;
    const { send, onState, onSaved } = this.options;
    try {
      const saved = await send({
        answers: batch.map(([questionId, given]) => ({ questionId, ...given })),
        events,
      });
      this.failures = 0;
      this.forget(batch, events.length);
      onState(this.isEmpty ? 'saved' : 'waiting');
      onSaved(saved);
    } catch (error) {
      const code = error instanceof ApiError ? error.code : 'unknown';
      if (code === 'time_over' || code === 'handed_in_already') {
        this.closed = true;
        onState('too_late');
      } else if (code === 'wrong_answer_kind' || code === 'invalid_input') {
        // Sending it again would never help, and it must not hold up the other answers.
        this.forget(batch, events.length);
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
      characters += typeof value === 'string' ? value.length : JSON.stringify(value).length;
      return index === 0 || characters <= MAX_CHARACTERS;
    });
  }

  /** What was changed again in the meantime stays. */
  private forget(batch: [string, Given][], events: number): void {
    for (const [id, { at }] of batch) if (this.pending.get(id)?.at === at) this.pending.delete(id);
    this.keep();
    this.events.splice(0, events);
    if (events > 0) this.keepEvents();
  }

  private keep(): void {
    this.write(this.key, this.pending.size > 0 ? [...this.pending] : null);
  }

  private keepEvents(): void {
    const { events, left } = this;
    this.write(this.eventsKey, events.length > 0 || left !== null ? { events, left } : null);
  }

  private write(key: string, value: unknown): void {
    const { storage } = this.options;
    try {
      if (value === null) storage.removeItem(key);
      else storage.setItem(key, JSON.stringify(value));
    } catch {
      // A full or forbidden storage must not stop the exam. The answers are still sent.
    }
  }

  private read<T>(key: string): T | null {
    try {
      return JSON.parse(this.options.storage.getItem(key) ?? 'null') as T | null;
    } catch {
      return null;
    }
  }
}

/** Which questions a student has seen, and wants to look at again. Only this device knows it. */
export class Bookmarks {
  constructor(
    private readonly id: string,
    private readonly storage: Store = deviceStorage(),
  ) {}

  read(): { seen: string[]; again: string[] } {
    try {
      const text = this.storage.getItem(`marks:${this.id}`);
      if (text) return JSON.parse(text) as { seen: string[]; again: string[] };
    } catch {
      // Starts with none.
    }
    return { seen: [], again: [] };
  }

  write(marks: { seen: string[]; again: string[] } | null): void {
    try {
      if (marks) this.storage.setItem(`marks:${this.id}`, JSON.stringify(marks));
      else this.storage.removeItem(`marks:${this.id}`);
    } catch {
      // It is only a help.
    }
  }
}

export function isAnswered(value: AnswerValue | undefined): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'boolean') return true;
  if (typeof value === 'string') return value.trim() !== '';
  return Object.values(value).some((part) => part.trim() !== '');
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
