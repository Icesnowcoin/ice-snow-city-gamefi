import express, { type RequestHandler } from "express";
import { createServer } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createApiRateLimiter,
  createGlobalRateLimiter,
  createIpRateLimiter,
  createUserRateLimiter,
} from "./rateLimiter";

const originalNodeEnv = process.env.NODE_ENV;
const originalRedisUrl = process.env.REDIS_URL;

async function requestThroughLimiter(
  middleware: RequestHandler,
  path: string,
  headers: Record<string, string> = {},
  userId?: string,
  mountPath = "/",
) {
  const app = express();
  if (userId) {
    app.use((req, _res, next) => {
      (req as any).user = { id: userId };
      next();
    });
  }
  app.use(mountPath, middleware);
  app.use((_req, res) => res.status(200).send("ok"));
  const server = createServer(app);

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    throw new Error("Failed to obtain test server address");
  }

  try {
    const response = await fetch(`http://127.0.0.1:${address.port}${path}`, { headers });
    await response.text();
    return response;
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

describe("rate limiter Express middleware paths", () => {
  beforeEach(() => {
    delete process.env.REDIS_URL;
  });

  afterEach(() => {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = originalRedisUrl;
  });

  it("skips the global limiter for development preview requests", async () => {
    process.env.NODE_ENV = "development";
    const response = await requestThroughLimiter(createGlobalRateLimiter(), "/game");

    expect(response.status).toBe(200);
    expect(response.headers.get("ratelimit-limit")).toBeNull();
  });

  it("emits production global rate-limit headers", async () => {
    process.env.NODE_ENV = "production";
    const response = await requestThroughLimiter(createGlobalRateLimiter(), "/api/trpc/health");

    expect(response.status).toBe(200);
    expect(response.headers.get("ratelimit-limit")).toBe("1000");
  });

  it("uses stricter API limits for sensitive paths and standard limits elsewhere", async () => {
    process.env.NODE_ENV = "production";
    const middleware = await createApiRateLimiter();
    const sensitive = await requestThroughLimiter(middleware, "/api/admin/settings");
    const ordinary = await requestThroughLimiter(middleware, "/api/game-state");

    expect(sensitive.headers.get("ratelimit-limit")).toBe("20");
    expect(ordinary.headers.get("ratelimit-limit")).toBe("100");
  });

  it("preserves API/sensitive limits and health skips under the actual /api/ mount", async () => {
    process.env.NODE_ENV = "production";
    const middleware = await createApiRateLimiter();
    const sensitive = await requestThroughLimiter(middleware, "/api/admin/settings.js", {}, undefined, "/api/");
    const assetSuffix = await requestThroughLimiter(middleware, "/api/assets/index.js", {}, undefined, "/api/");
    const health = await requestThroughLimiter(middleware, "/api/health", {}, undefined, "/api/");

    expect(sensitive.headers.get("ratelimit-limit")).toBe("20");
    expect(assetSuffix.headers.get("ratelimit-limit")).toBe("100");
    expect(health.headers.get("ratelimit-limit")).toBeNull();
  });

  it("does not mistake mount-relative API asset paths for game resources", async () => {
    process.env.NODE_ENV = "production";
    for (const middleware of [await createIpRateLimiter(), await createUserRateLimiter()]) {
      const mountedApi = await requestThroughLimiter(middleware, "/api/assets/index.js", {}, undefined, "/api/");
      const mountedAsset = await requestThroughLimiter(middleware, "/assets/index.js", {}, undefined, "/assets/");

      expect(mountedApi.headers.get("ratelimit-limit")).not.toBeNull();
      expect(mountedAsset.headers.get("ratelimit-limit")).toBeNull();
    }
  });

  it("skips OAuth callback but limits ordinary user requests", async () => {
    process.env.NODE_ENV = "production";
    const middleware = await createUserRateLimiter();
    const callback = await requestThroughLimiter(middleware, "/api/oauth/callback");
    const ordinary = await requestThroughLimiter(middleware, "/api/trpc/profile", {}, "user-42");

    expect(callback.headers.get("ratelimit-limit")).toBeNull();
    expect(ordinary.headers.get("ratelimit-limit")).toBe("200");
  });

  it("uses the memory store when Redis is not configured and skips health checks", async () => {
    process.env.NODE_ENV = "production";
    delete process.env.REDIS_URL;
    const middleware = await createIpRateLimiter();
    const health = await requestThroughLimiter(middleware, "/health");
    const ordinary = await requestThroughLimiter(middleware, "/api/trpc/profile");

    expect(health.status).toBe(200);
    expect(health.headers.get("ratelimit-limit")).toBeNull();
    expect(ordinary.headers.get("ratelimit-limit")).toBe("300");
  });
});
