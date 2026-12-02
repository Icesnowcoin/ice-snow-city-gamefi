import { afterEach, describe, expect, it } from "vitest";
import {
  getClientIp,
  isReadOnlyGameResource,
  shouldSkipClientRateLimit,
  shouldSkipDevelopmentRateLimit,
} from "./rateLimiter";

function requestWithIp(ip: string, forwarded?: string) {
  return {
    ip,
    headers: forwarded ? { "x-forwarded-for": forwarded } : {},
  } as any;
}

function requestForPath(originalUrl: string, method = "GET", path = originalUrl.split("?")[0]) {
  return { originalUrl, path, method, baseUrl: "", ...requestWithIp("203.0.113.10") } as any;
}

describe("rate limiter client key normalization", () => {
  it("normalizes IPv6 addresses through the express-rate-limit helper", () => {
    expect(getClientIp(requestWithIp("2001:db8:abcd:0012:0000:0000:0000:0001"))).toBe(
      "2001:db8:abcd::/56",
    );
  });

  it("prefers the first forwarded address and trims whitespace", () => {
    expect(
      getClientIp(requestWithIp("127.0.0.1", " 2001:db8:abcd:0012::2, 198.51.100.4")),
    ).toBe("2001:db8:abcd::/56");
  });
});

describe("rate limiter environment safety", () => {
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
  });

  it("skips application limiters in development previews", () => {
    process.env.NODE_ENV = "development";
    expect(shouldSkipDevelopmentRateLimit(requestWithIp("203.0.113.10"))).toBe(true);
    expect(shouldSkipClientRateLimit(requestForPath("/api/admin/settings", "POST"))).toBe(true);
  });

  it("keeps ordinary production requests rate-limited and preserves health checks", () => {
    process.env.NODE_ENV = "production";
    expect(shouldSkipDevelopmentRateLimit(requestWithIp("203.0.113.10"))).toBe(false);
    expect(shouldSkipClientRateLimit(requestForPath("/api/trpc/profile"))).toBe(false);
    for (const path of ["/health", "/api/health"]) {
      expect(shouldSkipDevelopmentRateLimit(requestForPath(path))).toBe(true);
      expect(shouldSkipClientRateLimit(requestForPath(path))).toBe(true);
    }
  });

  it("does not mix production game-resource exemptions into the global/API skip rule", () => {
    process.env.NODE_ENV = "production";
    const req = requestForPath("/micropolis/manifest.json");
    expect(shouldSkipClientRateLimit(req)).toBe(true);
    expect(shouldSkipDevelopmentRateLimit(req)).toBe(false);
  });
});

describe("read-only game resource allowlist", () => {
  const allowedPaths = [
    "/", "/game", "/game/first-store", "/opening", "/dashboard",
    "/game?level=first-store", "/__manus__/version.json?cache=123",
    "/micropolis/manifest.json", "/micropolis/micropolisengine.wasm?v=1",
    "/micropolis/micropolisengine.data", "/micropolis/snow.png",
    "/micropolis/MicropolisGPLLicenseNotice.md", "/micropolis/gpl-3.0.txt",
    "/assets/index-abc_123.js", "/assets/index-abc.css",
    "/assets/fonts/game-font.woff2", "/assets/sprites/snow.webp",
  ];

  it.each(allowedPaths)("exempts only GET/HEAD for %s", path => {
    expect(isReadOnlyGameResource(requestForPath(path, "GET"))).toBe(true);
    expect(isReadOnlyGameResource(requestForPath(path, "HEAD"))).toBe(true);
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      expect(isReadOnlyGameResource(requestForPath(path, method))).toBe(false);
    }
  });

  it.each([
    "/api/report.js", "/api/manifest.json", "/api/assets/index.js",
    "/api/micropolis/manifest.json", "/api/__manus__/version.json",
    "/api/game", "/secret.js", "/unknown", "/unknown.html", "/index.html",
    "/game/unknown", "/game/", "/dashboard/", "/manifest.json",
    "/micropolis", "/micropolis/", "/micropolis-other/snow.png",
    "/assets", "/assets/", "/assets-other/index.js", "/assets/no-extension",
    "/assets/config.json", "/assets/page.html", "/micropolis/page.html",
    "/__manus__/other.json", "/micropolis/../api/report.js",
    "/assets/../api/report.js", "/assets/./index.js", "/assets/.private/index.js",
    "/assets//index.js", "//assets/index.js", "/assets/index.js/",
    "/assets/%2e%2e/api/report.js", "/assets/%252e%252e/api/report.js",
    "/assets/nested%2findex.js", "/assets/nested%5cindex.js",
    "/assets/..\\api/report.js", "/assets/index.js%00", "/assets/index.js#fragment",
  ])("does not classify unsafe, unrelated or API path %s as static", path => {
    expect(isReadOnlyGameResource(requestForPath(path))).toBe(false);
  });

  it("uses originalUrl rather than the mount-relative req.path", () => {
    const req = { ...requestForPath("/api/assets/index.js", "GET", "/assets/index.js"), baseUrl: "/api" };
    expect(isReadOnlyGameResource(req)).toBe(false);
    expect(isReadOnlyGameResource({ ...req, originalUrl: "/api/game", path: "/game" })).toBe(false);
    expect(isReadOnlyGameResource({ ...req, originalUrl: "/api/", path: "/" })).toBe(false);
    expect(isReadOnlyGameResource(requestForPath("/micropolis/manifest.json", "GET", "/manifest.json"))).toBe(true);
  });

  it("reconstructs the full path with baseUrl when originalUrl is unavailable", () => {
    expect(isReadOnlyGameResource({ method: "GET", baseUrl: "/api", path: "/assets/index.js" } as any)).toBe(false);
    expect(isReadOnlyGameResource({ method: "GET", baseUrl: "/micropolis", path: "/manifest.json" } as any)).toBe(true);
  });
});
