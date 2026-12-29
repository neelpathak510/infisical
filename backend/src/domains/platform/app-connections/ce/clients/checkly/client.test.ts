import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RateLimitError } from "@app/lib/errors";

import { TChecklyConnectionConfig } from "../../models/providers/checkly/checkly-connection-types";
import { ChecklyClient } from "./client";

vi.mock("@app/lib/config/env", () => ({ getConfig: () => ({}) }));
vi.mock("@app/lib/logger", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() }
}));

const { requestMock } = vi.hoisted(() => ({ requestMock: vi.fn() }));
vi.mock("@app/lib/config/request", () => ({ createRequestClient: () => ({ request: requestMock }) }));

// Exercise a public write method: a 429 body must never be returned as a successful write.
describe("Checkly retry exhaustion", () => {
  const connection = { method: "api-key", credentials: { apiKey: "test-token" } } as TChecklyConnectionConfig;
  const write = () =>
    new ChecklyClient(connection).createVariable("account", { key: "KEY", value: "value", locked: true, secret: true });
  beforeEach(() => {
    vi.useFakeTimers();
    requestMock.mockReset();
  });
  afterEach(() => vi.useRealTimers());
  it("rejects a write after three retries instead of returning the 429 payload", async () => {
    requestMock.mockResolvedValue({ status: 429, headers: {}, data: { error: "rate limited" } });
    const assertion = expect(write()).rejects.toBeInstanceOf(RateLimitError);
    await vi.runAllTimersAsync();
    await assertion;
    expect(requestMock).toHaveBeenCalledTimes(4);
  });
  it("returns the successful write response when a retry recovers", async () => {
    const data = { key: "KEY" };
    requestMock
      .mockResolvedValueOnce({ status: 429, headers: {}, data: {} })
      .mockResolvedValue({ status: 200, headers: {}, data });
    const result = write();
    await vi.runAllTimersAsync();
    await expect(result).resolves.toEqual(data);
    expect(requestMock).toHaveBeenCalledTimes(2);
  });
  it("preserves non-rate-limit request failures", async () => {
    const error = new Error("connection reset");
    requestMock.mockRejectedValue(error);
    await expect(write()).rejects.toBe(error);
    expect(requestMock).toHaveBeenCalledTimes(1);
  });
});

type TListRequest = {
  method?: string;
  url?: string;
  params?: { limit?: number; page?: number };
};

const connection = { method: "api-key", credentials: { apiKey: "test-token" } } as TChecklyConnectionConfig;

const keysOf = (count: number) => Array.from({ length: count }, (_, i) => `KEY_${String(i + 1).padStart(3, "0")}`);

const pageOf = <T>(items: T[], params?: { limit?: number; page?: number }) => {
  const limit = params?.limit ?? 10;
  const page = params?.page ?? 1;
  return items.slice((page - 1) * limit, page * limit);
};

const fakePagedList = <T>(url: string, items: T[]) => {
  requestMock.mockImplementation(async (config: TListRequest) => {
    if (config.method === "GET" && config.url === url) {
      return { status: 200, headers: {}, data: pageOf(items, config.params) };
    }
    throw new Error(`unexpected ${config.method} ${config.url}`);
  });
};

describe("ChecklyClient.listVariables", () => {
  beforeEach(() => {
    requestMock.mockReset();
  });

  it.each([50, 51, 120])("returns every variable when Checkly holds %s", async (count) => {
    const variables = keysOf(count).map((key) => ({ key, value: key, locked: true, secret: true }));
    fakePagedList("/v1/variables", variables);

    const listed = await new ChecklyClient(connection).listVariables("account");

    expect(listed.map((variable) => variable.key)).toEqual(keysOf(count));
    expect(requestMock.mock.calls.every(([config]) => (config as TListRequest).params?.limit === 100)).toBe(true);
  });

  it("reads the next page when the first page is full", async () => {
    const variables = keysOf(120).map((key) => ({ key, value: key, locked: true, secret: true }));
    fakePagedList("/v1/variables", variables);

    await new ChecklyClient(connection).listVariables("account");

    expect(requestMock.mock.calls.map(([config]) => (config as TListRequest).params?.page)).toEqual([1, 2]);
  });

  it("stops after the page cap when Checkly keeps returning full pages", async () => {
    requestMock.mockImplementation(async (config: TListRequest) => {
      if (config.method === "GET" && config.url === "/v1/variables") {
        const page = config.params?.page ?? 1;
        return {
          status: 200,
          headers: {},
          data: keysOf(100).map((key) => ({ key: `${key}_${page}`, value: key, locked: true, secret: true }))
        };
      }
      throw new Error(`unexpected ${config.method} ${config.url}`);
    });

    await expect(new ChecklyClient(connection).listVariables("account")).rejects.toThrow(
      "Checkly returned more than 10000 items"
    );
    expect(requestMock).toHaveBeenCalledTimes(100);
  });
});

describe("ChecklyClient.listCheckGroups", () => {
  beforeEach(() => {
    requestMock.mockReset();
  });

  it("returns every check group across pages", async () => {
    const groups = Array.from({ length: 101 }, (_, i) => ({ id: i + 1, name: `group-${i + 1}` }));
    fakePagedList("/v1/check-groups", groups);

    const listed = await new ChecklyClient(connection).listCheckGroups("account");

    expect(listed).toEqual(groups.map((group) => ({ id: String(group.id), name: group.name })));
    expect(requestMock.mock.calls.map(([config]) => (config as TListRequest).params?.page)).toEqual([1, 2]);
  });
});
