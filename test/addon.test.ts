import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { createAddonHandler } from "../src/router.ts";

async function startTestServer(
  options: Parameters<typeof createAddonHandler>[0] = {}
): Promise<{ server: Server; baseUrl: string }> {
  const handler = createAddonHandler(options);
  const server = createServer((req, res) => {
    void handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Unexpected server address");
  }
  return { server, baseUrl: `http://127.0.0.1:${address.port}` };
}

describe("LastWave Lossless Addon", () => {
  let server: Server;
  let baseUrl: string;

  before(async () => {
    const started = await startTestServer();
    server = started.server;
    baseUrl = started.baseUrl;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  });

  it("serves /manifest.json with required LastWave fields", async () => {
    const res = await fetch(`${baseUrl}/manifest.json`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.id, "custom-lossless-hires");
    assert.deepEqual(body.resources, ["search", "stream"]);
    assert.equal(typeof body.version, "string");
  });

  it("searches catalog and caches responses", async () => {
    const res1 = await fetch(`${baseUrl}/search?q=demo&quality=hi_res&atmos=none`);
    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get("x-search-cache"), "MISS");
    const data1 = (await res1.json()) as { tracks: Array<Record<string, unknown>> };
    assert.equal(data1.tracks.length, 2);
    assert.equal(data1.tracks[0].bitDepth, 24);
    assert.equal(data1.tracks[0].sampleRate, 192000);
    assert.equal(data1.tracks[0].audioQuality, "HI_RES_LOSSLESS");

    const res2 = await fetch(`${baseUrl}/search?q=demo&quality=hi_res&atmos=none`);
    assert.equal(res2.status, 200);
    assert.equal(res2.headers.get("x-search-cache"), "HIT");
  });

  it("selects 16-bit/44.1kHz variant when quality=lossless", async () => {
    const res = await fetch(`${baseUrl}/stream/demo-hires-24-192?quality=lossless&atmos=none`);
    assert.equal(res.status, 200);
    const stream = (await res.json()) as Record<string, unknown>;
    assert.equal(stream.bitDepth, 16);
    assert.equal(stream.sampleRate, 44100);
    assert.equal(stream.audioQuality, "LOSSLESS");
    assert.equal(stream.codec, "flac");
  });

  it("supports /prewarm/:id with 202 started/duplicate and 400 invalid id", async () => {
    const bad = await fetch(`${baseUrl}/prewarm/bad%20id!`);
    assert.equal(bad.status, 400);

    const first = await fetch(`${baseUrl}/prewarm/demo-hires-24-96?quality=hi_res&atmos=none`);
    assert.equal(first.status, 202);
    assert.deepEqual(await first.json(), { state: "started" });

    const second = await fetch(`${baseUrl}/prewarm/demo-hires-24-96?quality=hi_res&atmos=none`);
    assert.equal(second.status, 202);
    assert.deepEqual(await second.json(), { state: "duplicate" });
  });

  it("returns 404 for unknown track id on /stream", async () => {
    const res = await fetch(`${baseUrl}/stream/nonexistent-track?quality=hi_res&atmos=none`);
    assert.equal(res.status, 404);
  });
});

describe("Token & HMAC-SHA256 Auth", () => {
  let server: Server;
  let baseUrl: string;
  const secret = "test-addon-secret";
  const token = "user-token-123";

  before(async () => {
    const started = await startTestServer({
      authConfig: {
        allowedTokens: new Set([token]),
        clientSecret: secret,
      },
    });
    server = started.server;
    baseUrl = started.baseUrl;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  });

  it("rejects unsigned or wrong-token requests with 403", async () => {
    const noToken = await fetch(`${baseUrl}/manifest.json`);
    assert.equal(noToken.status, 403);

    const noSig = await fetch(`${baseUrl}/a/${token}/manifest.json`);
    assert.equal(noSig.status, 403);
  });

  it("accepts valid LastWave HMAC-SHA256 signed requests", async () => {
    const path = `/a/${token}/manifest.json`;
    const ts = Math.floor(Date.now() / 1000).toString();
    const message = `${ts}\nGET\n${path}\n${token}`;
    const sign = createHmac("sha256", secret).update(message, "utf8").digest("hex");

    const res = await fetch(`${baseUrl}${path}`, {
      headers: {
        "X-LW-TS": ts,
        "X-LW-Sign": sign,
      },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.id, "custom-lossless-hires");
  });
});
