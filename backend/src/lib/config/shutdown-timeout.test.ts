import { describe, expect, test } from "vitest";

import { shutdownTimeoutSchema } from "./env";

const parse = (env: Record<string, string>) => shutdownTimeoutSchema.safeParse(env);

describe("SHUTDOWN_TIMEOUT", () => {
  test("defaults to 30 seconds", () => {
    const result = parse({});

    expect(result.success).toBe(true);
    if (result.success) expect(result.data.SHUTDOWN_TIMEOUT).toBe(30_000);
  });

  test("reads a duration string as milliseconds", () => {
    const result = parse({ SHUTDOWN_TIMEOUT: "45s" });

    expect(result.success).toBe(true);
    if (result.success) expect(result.data.SHUTDOWN_TIMEOUT).toBe(45_000);
  });

  test("rejects a duration it cannot parse", () => {
    const result = parse({ SHUTDOWN_TIMEOUT: "banana" });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe(
        'Invalid duration "banana" in SHUTDOWN_TIMEOUT. Expected a positive duration string such as "30s", "10m" or "6h".'
      );
    }
  });
});
