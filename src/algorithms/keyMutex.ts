/**
 * Node is single-threaded, but our algorithm methods are `async` and could
 * in principle be interleaved by the event loop between an `await` and the
 * next line. This tiny mutex serializes access per-key so two concurrent
 * requests for the same identity can never race on the same counter.
 *
 * This is the in-memory analog of what a Redis Lua script gives you for
 * free (atomicity) in a distributed deployment.
 */
export class KeyMutex {
  private chains = new Map<string, Promise<unknown>>();

  async run<T>(key: string, fn: () => Promise<T> | T): Promise<T> {
    const prev = this.chains.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((res) => (release = res));
    const chained = prev.then(() => gate);
    this.chains.set(key, chained);

    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.chains.get(key) === chained) {
        this.chains.delete(key);
      }
    }
  }
}
