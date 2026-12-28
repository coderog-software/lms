import type { Saved, Work } from '@coderog/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/api';
import { AnswerSaver, countdown, type SaveState } from '../src/exam';

/** A server that keeps the newest answers, as the real one does. */
class Server {
  answers = new Map<string, { value: unknown; at: number }>();
  requests = 0;
  problem: string | null = null;
  /** The answers arrive, but the confirmation does not. */
  loseReply = false;

  send = (work: Work): Promise<Saved> => {
    this.requests += 1;
    if (this.problem) return Promise.reject(new ApiError(this.problem));
    for (const { questionId, value, at } of work.answers) {
      if ((this.answers.get(questionId)?.at ?? -1) < at)
        this.answers.set(questionId, { value, at });
    }
    if (this.loseReply) return Promise.reject(new ApiError('offline'));
    return Promise.resolve({ serverTime: new Date().toISOString(), endsAt: null });
  };
  value = (id: string) => this.answers.get(id)?.value;
}

const memory = () => {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    items,
  };
};

describe('AnswerSaver', () => {
  let server: Server;
  let storage: ReturnType<typeof memory>;
  let states: SaveState[];
  const open = () =>
    new AnswerSaver({
      id: 'attempt',
      send: server.send,
      onState: (state) => states.push(state),
      storage,
      random: () => 0.5,
    });
  const seconds = (count: number) => vi.advanceTimersByTimeAsync(count * 1000);

  beforeEach(() => {
    vi.useFakeTimers();
    server = new Server();
    storage = memory();
    states = [];
  });
  afterEach(() => vi.useRealTimers());

  it('sends many answers together, and nothing when nothing changed', async () => {
    const saver = open();
    saver.set('1', 'a');
    await seconds(10);
    saver.set('2', 'b');
    saver.set('1', 'c');
    expect(server.requests).toBe(0);
    await seconds(21);
    expect([server.requests, server.value('1'), server.value('2')]).toEqual([1, 'c', 'b']);
    expect([states.at(-1), storage.items.size]).toEqual(['saved', 0]);
    await seconds(300);
    expect(server.requests).toBe(1);
  });

  it('keeps answers while there is no connection, and sends them when it is back', async () => {
    const saver = open();
    server.problem = 'offline';
    saver.set('1', 'a');
    await seconds(31);
    expect(states.at(-1)).toBe('offline');
    saver.set('2', 'b');
    expect(states.at(-1)).toBe('offline');
    await seconds(600);
    // It tries again and again, but not all the time.
    expect(server.requests).toBeGreaterThan(5);
    expect(server.requests).toBeLessThan(40);
    server.problem = null;
    saver.nudge();
    await seconds(1);
    expect([server.value('1'), server.value('2'), states.at(-1)]).toEqual(['a', 'b', 'saved']);
  });

  it('continues after the page was closed', async () => {
    server.problem = 'offline';
    const first = open();
    first.set('1', 'a');
    first.stop();
    server.problem = null;
    const second = open();
    expect(second.unsaved.get('1')?.value).toBe('a');
    second.resume();
    await seconds(1);
    expect(server.value('1')).toBe('a');
    expect(open().unsaved.size).toBe(0);
  });

  it('sends an answer again when only the confirmation was lost', async () => {
    const saver = open();
    server.loseReply = true;
    saver.set('1', 'a');
    await seconds(31);
    expect(saver.unsaved.size).toBe(1);
    server.loseReply = false;
    saver.set('1', 'b');
    await saver.flush();
    expect([server.value('1'), saver.unsaved.size]).toEqual(['b', 0]);
  });

  it('does not forget an answer that changes while the older one is on its way', async () => {
    let arrive = () => {};
    const saver = new AnswerSaver({
      id: 'attempt',
      send: (work) =>
        new Promise((resolve) => {
          arrive = () => void server.send(work).then(resolve);
        }),
      onState: (state) => states.push(state),
      storage,
    });
    saver.set('1', 'old');
    const flushed = saver.flush();
    saver.set('1', 'new');
    arrive();
    await seconds(0);
    expect(saver.unsaved.get('1')?.value).toBe('new');
    arrive();
    await flushed;
    expect(server.value('1')).toBe('new');
  });

  it('stops when the time is over, and still has the answers', async () => {
    const saver = open();
    server.problem = 'time_over';
    saver.set('1', 'a');
    await expect(saver.flush()).rejects.toThrow('time_over');
    expect(states.at(-1)).toBe('too_late');
    await seconds(600);
    expect(server.requests).toBe(1);
    expect(open().unsaved.get('1')?.value).toBe('a');
  });

  it('is not held up by an answer that the server cannot use', async () => {
    const saver = open();
    server.problem = 'wrong_answer_kind';
    saver.set('1', 'a');
    await expect(saver.flush()).rejects.toThrow('wrong_answer_kind');
    server.problem = null;
    saver.set('2', 'b');
    await saver.flush();
    expect(server.value('2')).toBe('b');
  });

  it('sends very long answers in parts', async () => {
    const saver = open();
    for (let i = 0; i < 40; i++) saver.set(String(i), 'x'.repeat(20_000));
    await saver.flush();
    expect(server.requests).toBe(4);
    expect(server.answers.size).toBe(40);
  });

  it('works without a storage', async () => {
    const refuse = () => {
      throw new Error('forbidden');
    };
    storage = { ...storage, getItem: refuse, setItem: refuse, removeItem: refuse };
    const saver = open();
    saver.set('1', 'a');
    await saver.flush();
    expect(server.value('1')).toBe('a');
  });
});

describe('countdown', () => {
  it.each([
    [0, '0:00'],
    [-5000, '0:00'],
    [59_001, '1:00'],
    [605_000, '10:05'],
    [3_909_000, '1:05:09'],
  ])('%i', (left, text) => expect(countdown(left)).toBe(text));
});
