import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  computeNextBuildNumber,
  createAscJwt,
  resolveNextBuildNumber,
} from "../scripts/resolve-asc-build-number.mjs";

function withTempAscKey(fn) {
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const cacheBase = path.join(os.homedir(), ".cache", "nova-test");
  fs.mkdirSync(cacheBase, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(cacheBase, "asc-"));
  const keyPath = path.join(tmpDir, "AuthKey_TEST.p8");
  fs.writeFileSync(keyPath, privateKey.export({ type: "pkcs8", format: "pem" }));
  return Promise.resolve()
    .then(() => fn(keyPath))
    .finally(() => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });
}

test("computeNextBuildNumber picks max(minBuildNumber, maxExisting + 1)", () => {
  assert.equal(computeNextBuildNumber({ versions: [], minBuildNumber: 2 }), "2");
  assert.equal(computeNextBuildNumber({ versions: ["1", "2"], minBuildNumber: 2 }), "3");
  assert.equal(computeNextBuildNumber({ versions: ["2", "7", "3.1"], minBuildNumber: 2 }), "8");
  assert.equal(computeNextBuildNumber({ versions: ["1", "2"], minBuildNumber: 12 }), "12");
  assert.equal(computeNextBuildNumber({ versions: ["not-a-num", ""], minBuildNumber: 4 }), "4");
});

test("createAscJwt produces a verifiable ES256 JWT with expected claims", () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const privatePem = privateKey.export({ type: "pkcs8", format: "pem" });
  const token = createAscJwt({
    keyId: "KEY123",
    issuerId: "ISSUER456",
    privateKeyPem: privatePem,
    nowSeconds: 1_700_000_000,
  });
  const parts = token.split(".");
  assert.equal(parts.length, 3);
  const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  assert.deepEqual(header, { alg: "ES256", kid: "KEY123", typ: "JWT" });
  assert.deepEqual(payload, {
    iss: "ISSUER456",
    iat: 1_700_000_000,
    exp: 1_700_000_600,
    aud: "appstoreconnect-v1",
  });
  const verified = crypto.verify(
    "sha256",
    Buffer.from(`${parts[0]}.${parts[1]}`, "utf8"),
    { key: publicKey, dsaEncoding: "ieee-p1363" },
    Buffer.from(parts[2], "base64url"),
  );
  assert.equal(verified, true);
});

test("resolveNextBuildNumber queries ASC builds with slim sorted projection and bumps past existing version", async () => {
  await withTempAscKey(async (keyPath) => {
    let seenUrl = "";
    let seenAuth = "";
    const next = await resolveNextBuildNumber({
      appId: "6751020702",
      keyId: "KEY123",
      issuerId: "ISSUER456",
      keyPath,
      minBuildNumber: 2,
      fetchFn: async (url, init) => {
        seenUrl = url;
        seenAuth = init.headers.Authorization;
        return new Response(
          JSON.stringify({
            data: [
              { attributes: { version: "1" } },
              { attributes: { version: "2" } },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });
    assert.equal(next, "3");
    assert.match(seenUrl, /filter\[app\]=6751020702/);
    assert.match(seenUrl, /fields\[builds\]=version/);
    assert.match(seenUrl, /sort=-uploadedDate/);
    assert.match(seenUrl, /limit=200/);
    assert.match(seenAuth, /^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  });
});

test("resolveNextBuildNumber follows safe ASC pagination links and stops on repeated URLs", async () => {
  await withTempAscKey(async (keyPath) => {
    const requestedUrls = [];
    const page2Url = "https://api.appstoreconnect.apple.com/v1/builds?cursor=page2";
    const next = await resolveNextBuildNumber({
      appId: "6751020702",
      keyId: "KEY123",
      issuerId: "ISSUER456",
      keyPath,
      minBuildNumber: 5,
      fetchFn: async (url) => {
        requestedUrls.push(url);
        if (requestedUrls.length === 1) {
          return new Response(
            JSON.stringify({
              data: [{ attributes: { version: "51" } }],
              links: { next: page2Url },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            data: [{ attributes: { version: "84" } }],
            links: { next: page2Url }, // repeated cursor should terminate cleanly
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });
    assert.equal(next, "85");
    assert.equal(requestedUrls.length, 2);
  });
});

test("resolveNextBuildNumber refuses untrusted off-origin pagination links to protect Bearer JWT", async () => {
  await withTempAscKey(async (keyPath) => {
    let calls = 0;
    await assert.rejects(
      () =>
        resolveNextBuildNumber({
          appId: "6751020702",
          keyId: "KEY123",
          issuerId: "ISSUER456",
          keyPath,
          fetchFn: async () => {
            calls += 1;
            return new Response(
              JSON.stringify({
                data: [{ attributes: { version: "10" } }],
                links: { next: "https://evil.example.com/v1/builds?cursor=steal" },
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          },
        }),
      /untrusted ASC pagination URL/,
    );
    assert.equal(calls, 1);
  });
});

test("resolveNextBuildNumber retries once on transient HTTP 503/429 responses", async () => {
  await withTempAscKey(async (keyPath) => {
    let attempts = 0;
    const sleepCalls = [];
    const next = await resolveNextBuildNumber({
      appId: "6751020702",
      keyId: "KEY123",
      issuerId: "ISSUER456",
      keyPath,
      minBuildNumber: 1,
      retryDelayMs: 5,
      sleep: async (ms) => {
        sleepCalls.push(ms);
      },
      fetchFn: async () => {
        attempts += 1;
        if (attempts === 1) {
          return new Response("Service Unavailable", { status: 503 });
        }
        return new Response(
          JSON.stringify({ data: [{ attributes: { version: "19" } }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });
    assert.equal(next, "20");
    assert.equal(attempts, 2);
    assert.deepEqual(sleepCalls, [5]);
  });
});
