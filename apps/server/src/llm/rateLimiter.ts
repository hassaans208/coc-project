/**
 * Hand-written sliding-window limiter: at most `rpm` calls start within any
 * trailing 60s window. Callers queue instead of failing when the window is full.
 */
export class RateLimiter {
  private timestamps: number[] = [];
  private queue: Array<() => void> = [];

  constructor(private readonly rpm: number) {}

  get queueLength(): number {
    return this.queue.length;
  }

  async schedule<T>(fn: () => Promise<T>): Promise<T> {
    await this.waitForSlot();
    return fn();
  }

  private waitForSlot(): Promise<void> {
    return new Promise((resolve) => {
      this.queue.push(resolve);
      this.drain();
    });
  }

  private drain(): void {
    const now = Date.now();
    this.timestamps = this.timestamps.filter((t) => now - t < 60_000);

    while (this.queue.length > 0 && this.timestamps.length < this.rpm) {
      const resolve = this.queue.shift()!;
      this.timestamps.push(Date.now());
      resolve();
    }

    if (this.queue.length > 0) {
      const oldest = this.timestamps[0];
      const wait = Math.max(50, 60_000 - (Date.now() - oldest) + 10);
      setTimeout(() => this.drain(), wait);
    }
  }
}
