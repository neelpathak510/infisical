import { describe, expect, test } from "vitest";

import { rotationParameters, type RotationResource } from "./model";
import {
  CloudflareApiTokenPolicyEffect,
  CloudflareApiTokenPolicyRowSchema,
  CloudflareApiTokenPolicyScope,
  CloudflareApiTokenRotationSchema,
  mergePolicyRows,
  SecretRotation,
  type TCloudflareApiTokenPolicyRow,
  type TCloudflareApiTokenPolicyStored
} from "./schemas";

const rotation = (overrides: Partial<RotationResource> = {}): RotationResource => ({
  id: "rotation-id",
  kind: "rotation",
  project: "project-id",
  environment: "dev",
  path: "/",
  name: "cf-token",
  provider: "Cloudflare API Token",
  connection: "cloudflare",
  connectionId: "00000000-0000-4000-8000-000000000001",
  status: "success",
  autoRotation: true,
  lastRotatedAt: "2026-01-01T00:00:00Z",
  managedKeys: ["CLOUDFLARE_API_TOKEN_ID", "CLOUDFLARE_API_TOKEN"],
  type: SecretRotation.CloudflareApiToken,
  rotationInterval: 30,
  rotateAtUtc: { hours: 0, minutes: 0 },
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  ...overrides
});

const storedPolicies: TCloudflareApiTokenPolicyStored[] = [
  {
    effect: CloudflareApiTokenPolicyEffect.Allow,
    scope: CloudflareApiTokenPolicyScope.Account,
    zoneIds: [],
    permissionGroupIds: ["group-a", "group-b"]
  },
  {
    effect: CloudflareApiTokenPolicyEffect.Allow,
    scope: CloudflareApiTokenPolicyScope.Zones,
    zoneIds: ["zone-1"],
    permissionGroupIds: ["group-c"]
  }
];

const explodedPolicies: TCloudflareApiTokenPolicyRow[] = [
  {
    effect: CloudflareApiTokenPolicyEffect.Allow,
    scope: CloudflareApiTokenPolicyScope.Account,
    zoneIds: [],
    permissionGroupId: "group-a"
  },
  {
    effect: CloudflareApiTokenPolicyEffect.Allow,
    scope: CloudflareApiTokenPolicyScope.Account,
    zoneIds: [],
    permissionGroupId: "group-b"
  },
  {
    effect: CloudflareApiTokenPolicyEffect.Allow,
    scope: CloudflareApiTokenPolicyScope.Zones,
    zoneIds: ["zone-1"],
    permissionGroupId: "group-c"
  }
];

describe("rotationParameters", () => {
  test("expands stored Cloudflare policies to one row per permission group", () => {
    const parameters = rotationParameters(
      rotation({
        parameters: {
          name: "infisical-rotated-token",
          policies: storedPolicies,
          allowedIps: ["1.1.1.1"]
        }
      }),
      []
    );

    expect(parameters).toEqual({
      name: "infisical-rotated-token",
      policies: explodedPolicies,
      allowedIps: ["1.1.1.1"]
    });
    expect(CloudflareApiTokenPolicyRowSchema.array().safeParse(parameters.policies).success).toBe(
      true
    );
  });

  test("round-trips exploded Cloudflare rows back to the stored policies", () => {
    const parameters = rotationParameters(
      rotation({ parameters: { name: "infisical-rotated-token", policies: storedPolicies } }),
      []
    );

    expect(mergePolicyRows(parameters.policies as TCloudflareApiTokenPolicyRow[])).toEqual(
      storedPolicies
    );
  });

  test("lets a saved Cloudflare rotation pass form validation without re-entering policies", () => {
    const parameters = rotationParameters(
      rotation({ parameters: { name: "infisical-rotated-token", policies: storedPolicies } }),
      []
    );

    const parsed = CloudflareApiTokenRotationSchema.safeParse({
      type: SecretRotation.CloudflareApiToken,
      name: "cf-token",
      description: "",
      connection: {
        name: "cloudflare",
        id: "00000000-0000-4000-8000-000000000001"
      },
      environment: { slug: "dev", id: "dev", name: "dev" },
      secretPath: "/",
      isAutoRotationEnabled: true,
      rotationInterval: 30,
      rotateAtUtc: { hours: 0, minutes: 0 },
      parameters,
      secretsMapping: {
        tokenId: "CLOUDFLARE_API_TOKEN_ID",
        apiToken: "CLOUDFLARE_API_TOKEN"
      }
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.parameters.policies).toEqual(storedPolicies);
    }
  });

  test("leaves already-exploded Cloudflare policy rows unchanged", () => {
    const parameters = rotationParameters(
      rotation({
        parameters: { name: "infisical-rotated-token", policies: explodedPolicies }
      }),
      []
    );

    expect(parameters.policies).toEqual(explodedPolicies);
  });

  test("leaves unknown Cloudflare policy shapes unchanged", () => {
    const unknownPolicies = [null, "nope", { effect: "allow" }, { permissionGroupIds: "oops" }];
    const parameters = rotationParameters(
      rotation({
        parameters: { name: "infisical-rotated-token", policies: unknownPolicies }
      }),
      []
    );

    expect(parameters.policies).toEqual(unknownPolicies);
  });

  test("passes other rotation types through unchanged", () => {
    const parameters = { clientId: "auth0-client" };
    const result = rotationParameters(
      rotation({
        type: SecretRotation.Auth0ClientSecret,
        provider: "Auth0 Client Secret",
        parameters
      }),
      []
    );

    expect(result).toBe(parameters);
  });
});
