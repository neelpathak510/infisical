import { AxiosError, AxiosResponse } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@app/lib/config/env", () => ({ getConfig: () => ({}) }));
vi.mock("@app/lib/logger", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() }
}));

const { requestMock } = vi.hoisted(() => ({ requestMock: vi.fn() }));
vi.mock("@app/lib/config/request", () => ({ createRequestClient: () => ({ request: requestMock }) }));
vi.mock("@app/services/secret-sync/secret-sync-fns", () => ({
  matchesSchema: () => true
}));
vi.mock("../secret-sync-maps", () => ({ SECRET_SYNC_NAME_MAP: { checkly: "Checkly" } }));

/* eslint-disable import/first */
import { TSecretSyncPayload } from "../secret-sync-payload";
import { ChecklySyncFns } from "./checkly-sync-fns";
import { TChecklySyncWithCredentials } from "./checkly-sync-types";
/* eslint-enable import/first */

type TChecklyRequest = {
  method?: string;
  url?: string;
  params?: { limit?: number; page?: number };
  data?: { key: string; value: string; locked?: boolean; secret?: boolean };
};

type TStoredVariable = { key: string; value: string; locked: boolean; secret: boolean };

const axiosErrorWithStatus = (status: number) =>
  new AxiosError("Request failed", undefined, undefined, undefined, { status, data: {}, headers: {} } as AxiosResponse);

const keysOf = (count: number) => Array.from({ length: count }, (_, i) => `KEY_${String(i + 1).padStart(3, "0")}`);

const fakeCheckly = (initialKeys: string[]) => {
  const variables = new Map<string, TStoredVariable>(
    initialKeys.map((key) => [key, { key, value: `old-${key}`, locked: true, secret: true }])
  );

  requestMock.mockImplementation(async (config: TChecklyRequest) => {
    const method = config.method ?? "GET";
    const url = config.url ?? "";

    if (method === "GET" && url === "/v1/variables") {
      const all = [...variables.values()];
      const limit = config.params?.limit ?? 10;
      const page = config.params?.page ?? 1;
      return { status: 200, headers: {}, data: all.slice((page - 1) * limit, page * limit) };
    }

    const keyMatch = url.match(/^\/v1\/variables\/(.+)$/);
    if (keyMatch) {
      const key = decodeURIComponent(keyMatch[1]);
      if (method === "GET") {
        const variable = variables.get(key);
        if (!variable) throw axiosErrorWithStatus(404);
        return { status: 200, headers: {}, data: variable };
      }
      if (method === "PUT") {
        const existing = variables.get(key);
        if (!existing) throw axiosErrorWithStatus(404);
        variables.set(key, { ...existing, ...config.data, key });
        return { status: 200, headers: {}, data: variables.get(key) };
      }
      if (method === "DELETE") {
        if (!variables.has(key)) throw axiosErrorWithStatus(404);
        variables.delete(key);
        return { status: 200, headers: {}, data: {} };
      }
    }

    if (method === "POST" && url === "/v1/variables") {
      const created = {
        key: config.data!.key,
        value: config.data!.value,
        locked: config.data!.locked ?? true,
        secret: config.data!.secret ?? true
      };
      variables.set(created.key, created);
      return { status: 200, headers: {}, data: created };
    }

    throw new Error(`unexpected ${method} ${url}`);
  });

  return {
    keys: () => [...variables.keys()]
  };
};

const sync = {
  destination: "checkly",
  destinationConfig: { accountId: "account-id" },
  environment: { slug: "prod" },
  syncOptions: { disableSecretDeletion: false },
  connection: { method: "api-key", credentials: { apiKey: "token" } }
} as unknown as TChecklySyncWithCredentials;

const payloadOf = (keys: string[]) =>
  ({
    flatten: () => Object.fromEntries(keys.map((key) => [key, { value: `${key}-value` }]))
  }) as unknown as TSecretSyncPayload;

describe("ChecklySyncFns", () => {
  beforeEach(() => {
    requestMock.mockReset();
  });

  describe.each([50, 51, 120])("with %s Checkly variables", (count) => {
    it("deletes a leftover variable that is not on the first list page", async () => {
      const keys = keysOf(count);
      const leftover = keys[count - 1];
      const checkly = fakeCheckly(keys);

      await ChecklySyncFns.syncSecrets(sync, payloadOf(keys.slice(0, -1)));

      expect(checkly.keys()).toEqual(keys.slice(0, -1));
      expect(checkly.keys()).not.toContain(leftover);
    });

    it("removes every synced variable when the sync is deleted", async () => {
      const keys = keysOf(count);
      const checkly = fakeCheckly(keys);

      await ChecklySyncFns.removeSecrets(sync, payloadOf(keys));

      expect(checkly.keys()).toEqual([]);
    });
  });
});
