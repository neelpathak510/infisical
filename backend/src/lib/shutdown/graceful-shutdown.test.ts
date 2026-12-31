import { afterEach, describe, expect, test, vi } from "vitest";

import { shutdownWithDeadline } from "./graceful-shutdown";

afterEach(() => {
  vi.useRealTimers();
});

describe("shutdownWithDeadline", () => {
  test("exits cleanly when every step finishes", async () => {
    const logger = { error: vi.fn() };
    const exit = vi.fn();
    const closeServer = vi.fn(async () => undefined);
    const closeQueues = vi.fn(async () => undefined);

    await shutdownWithDeadline({
      steps: [
        { name: "close HTTP server", run: closeServer },
        { name: "shut down queues", run: closeQueues }
      ],
      timeoutMs: 30_000,
      logger,
      exit
    });

    expect(closeServer).toHaveBeenCalledOnce();
    expect(closeQueues).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledWith(0);
    expect(logger.error).not.toHaveBeenCalled();
  });

  test("times out and logs the stalled step", async () => {
    vi.useFakeTimers();
    const logger = { error: vi.fn() };
    const exit = vi.fn();

    const pending = shutdownWithDeadline({
      steps: [
        { name: "close HTTP server", run: async () => undefined },
        { name: "shut down queues", run: () => new Promise(() => {}) }
      ],
      timeoutMs: 30_000,
      logger,
      exit
    });

    await vi.advanceTimersByTimeAsync(29_999);
    expect(exit).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    await pending;

    expect(exit).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledWith(1);
    expect(logger.error).toHaveBeenCalledOnce();
    expect(logger.error.mock.calls[0]?.[0]).toEqual({ step: "shut down queues", timeoutMs: 30_000 });
    expect(logger.error.mock.calls[0]?.[1]).toBe(
      'Shutdown timed out after 30000ms while waiting for "shut down queues"'
    );
  });

  test("exits non-zero when a step throws", async () => {
    const logger = { error: vi.fn() };
    const exit = vi.fn();
    const failure = new Error("queue close failed");

    await shutdownWithDeadline({
      steps: [{ name: "shut down queues", run: async () => Promise.reject(failure) }],
      timeoutMs: 30_000,
      logger,
      exit
    });

    expect(exit).toHaveBeenCalledWith(1);
    expect(logger.error).toHaveBeenCalledWith(failure, 'Shutdown failed while waiting for "shut down queues"');
  });
});
