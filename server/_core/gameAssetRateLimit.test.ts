import express, { type Express, type RequestHandler } from "express";
import { createServer } from "node:http";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createApiRateLimiter,
  createGlobalRateLimiter,
  createIpRateLimiter,
  createUserRateLimiter,
} from "./rateLimiter";

const originalNodeEnv = process.env.NODE_ENV;
const originalRedisUrl = process.env.REDIS_URL;

async function withLocalServer(app: Express, run: (request: (url: string, method?: string) => Promise<Response>) => Promise<void>) {
  const server = createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("Failed to obtain loopback test port");
  }

  try {
    await run(async (url, method = "GET") => {
      // Sequential, tiny loopback responses only; no public host or concurrency.
      const response = await fetch(`http://127.0.0.1:${address.port}${url}`, { method });
      await response.text();
      return response;
    });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

async function productionApp() {
  const app = express();
  app.set("trust proxy", 1);
  // Match index.ts: all three limiters precede static serving; API is mounted.
  app.use(createGlobalRateLimiter());
  app.use(await createIpRateLimiter());
  app.use(await createUserRateLimiter());
  app.use("/api/", (req, res, next) => {
    // Assert the actual Express mount-relative path, not a standalone limiter.
    res.setHeader("x-test-relative-path", req.path);
    res.setHeader("x-test-original-url", req.originalUrl);
    next();
  }, await createApiRateLimiter());
  app.use("/api/", (_req, res) => res.status(200).send("ok"));
  app.use(express.static(path.resolve(import.meta.dirname, "../../client/public")));
  // Small deterministic stand-ins for Vite build assets, config and HTML fallback.
  app.use((_req, res) => res.status(200).send("ok"));
  return app;
}

describe("production game loading rate-limit regression (loopback only)", () => {
  beforeEach(() => {
    process.env.NODE_ENV = "production";
    delete process.env.REDIS_URL;
  });

  afterEach(() => {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = originalRedisUrl;
  });

  it("serves over 200 static reads and manifest while preserving the mounted API 100-request limit", async () => {
    await withLocalServer(await productionApp(), async request => {
      for (let count = 0; count < 205; count++) {
        const response = count % 2 === 0
          ? await request(`/micropolis/manifest.json?v=${count}`)
          : await request("/micropolis/micropolisengine.wasm", "HEAD");
        expect(response.status).toBe(200);
        // Only global headers remain: game files do not consume IP/user budgets.
        expect(response.headers.get("ratelimit-limit")).toBe("1000");
      }
      const manifest = await request("/micropolis/manifest.json");
      expect(manifest.status).toBe(200);
      expect(manifest.headers.get("content-type")).toContain("application/json");
      for (const url of ["/assets/index-test.js", "/assets/index-test.css", "/", "/game", "/game/first-store", "/opening", "/dashboard", "/__manus__/version.json"]) {
        const resource = await request(url, "HEAD");
        expect(resource.status).toBe(200);
        expect(resource.headers.get("ratelimit-limit")).toBe("1000");
      }
      for (let count = 1; count <= 100; count++) {
        // Suffix and apparent static directory must not exempt a real API URL.
        const response = await request("/api/assets/index.js");
        expect(response.status).toBe(200);
        expect(response.headers.get("ratelimit-limit")).toBe("100");
        expect(response.headers.get("x-test-relative-path")).toBe("/assets/index.js");
        expect(response.headers.get("x-test-original-url")).toBe("/api/assets/index.js");
      }
      expect((await request("/api/assets/index.js")).status).toBe(429);
      expect((await request("/micropolis/manifest.json")).status).toBe(200);
    });
  }, 15000);

  it("keeps sensitive API limits at 20 and preserves mounted health-check skips", async () => {
    await withLocalServer(await productionApp(), async request => {
      for (let count = 0; count < 20; count++) {
        const response = await request("/api/admin/settings.js");
        expect(response.status).toBe(200);
        expect(response.headers.get("ratelimit-limit")).toBe("20");
        expect(response.headers.get("x-test-relative-path")).toBe("/admin/settings.js");
      }
      expect((await request("/api/admin/settings.js")).status).toBe(429);
      for (const url of ["/health", "/api/health"]) {
        const response = await request(url);
        expect(response.status).toBe(200);
        expect(response.headers.get("ratelimit-limit")).toBeNull();
      }
      expect((await request("/micropolis/manifest.json")).status).toBe(200);
    });
  });

  it("keeps POST and encoded traversal in client budgets instead of the static exemption", async () => {
    await withLocalServer(await productionApp(), async request => {
      const read = await request("/micropolis/manifest.json");
      expect(read.headers.get("ratelimit-limit")).toBe("1000");
      for (const [url, method] of [
        ["/micropolis/manifest.json", "POST"],
        ["/assets/index-test.js", "POST"],
        ["/game", "POST"],
        ["/assets/%252e%252e/api/report.js", "GET"],
        ["/assets/nested%2findex.js", "GET"],
        ["/assets/..%5capi/report.js", "GET"],
      ]) {
        const response = await request(url, method);
        expect(response.status).toBe(200);
        expect(response.headers.get("ratelimit-limit")).toBe("200");
      }
    });
  });

  it.each([
    ["user", 200, createUserRateLimiter],
    ["IP", 300, createIpRateLimiter],
  ] as const)("preserves the %s client budget at %i for non-static API reads", async (_name, limit, createLimiter) => {
    const app = express();
    // Isolate each original client budget: full-stack API would stop at 100 first.
    const middleware: RequestHandler = await createLimiter();
    app.use(middleware);
    app.use((_req, res) => res.status(200).send("ok"));
    await withLocalServer(app, async request => {
      for (let count = 0; count < limit; count++) {
        expect((await request("/api/report.js")).status).toBe(200);
      }
      expect((await request("/api/report.js")).status).toBe(429);
      const manifest = await request("/micropolis/manifest.json");
      expect(manifest.status).toBe(200);
      expect(manifest.headers.get("ratelimit-limit")).toBeNull();
    });
  }, 15000);
});
