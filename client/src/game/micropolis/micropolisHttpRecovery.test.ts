import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
import { createMicropolisBrowserSession, parseMicropolisRetryAfter, validateMicropolisBrowserAssets } from './micropolisBridge';

async function realAsset(url: string): Promise<Response> {
  const bytes = await readFile(`${process.cwd()}/client/public${url}`);
  return new Response(new Uint8Array(bytes), { status: 200 });
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
function setupFetch(fn: (url: string) => Promise<Response>) {
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('caches', undefined);
  vi.stubGlobal('fetch', (url: string) => fn(String(url)));
}

describe('HTTP429恢复：真实 WASM 字节与原生会话，无 fallback', () => {
  it.each([
    [null, 60_000], ['', 60_000], ['garbage', 60_000], ['60', 60_000], ['2', 2000], ['0', 1000],
    ['-1', 60_000], ['0x1', 60_000],
  ])('Retry-After %s -> %d ms', (value, expected) => {
    expect(parseMicropolisRetryAfter(value, 1_000_000)).toBe(expected);
  });
  it('支持 HTTP 日期形式，不提前重试', () => {
    const now = Date.parse('2026-12-02T12:00:00Z');
    expect(parseMicropolisRetryAfter('Wed, 02 Dec 2026 12:01:00 GMT', now)).toBe(60_000);
  });
  it('manifest 429 时用同构建固定清单，真实资源通过 hash 后仍能建立原生会话', async () => {
    const urls: string[] = [];
    setupFetch(async url => { urls.push(url); return url.endsWith('manifest.json') ? new Response('limited', { status: 429 }) : realAsset(url); });
    const session = await createMicropolisBrowserSession();
    try {
      expect(session.fallback).not.toBe(true);
      expect(session.mapData.length).toBe(12_000);
      session.city.init(); session.city.clearMap(); session.city.setFunds(500);
      expect(session.applyTool('road', 10, 10).ok).toBe(true);
      expect(session.snapshot().funds).toBe(490);
      expect(urls.filter(u => u.endsWith('manifest.json'))).toHaveLength(1);
    } finally { session.dispose(); }
  }, 20_000);
  it('固定清单不是假模拟：资源字节损坏仍然阻断', async () => {
    const damaged = new Uint8Array(await readFile(`${process.cwd()}/client/public/micropolis/micropolisengine.wasm`));
    damaged[damaged.length - 1] ^= 1; // Same length: SHA-256, not only size, must reject.
    setupFetch(async url => url.endsWith('manifest.json') ? new Response('limited', { status: 429 }) : url.endsWith('.wasm') ? new Response(damaged) : realAsset(url));
    await expect(validateMicropolisBrowserAssets()).rejects.toThrow('manifest 校验不一致');
  });
  it('manifest版本不匹配不会使用内置清单掩盖错误', async () => {
    setupFetch(async url => url.endsWith('manifest.json') ? new Response(JSON.stringify({ schemaVersion: 1, releaseVersion: 'wrong-release', assets: {
      'micropolisengine.wasm': { bytes: 8, sha256: 'a'.repeat(64) }, 'micropolisengine.data': { bytes: 3, sha256: 'b'.repeat(64) },
    } })) : realAsset(url));
    await expect(validateMicropolisBrowserAssets()).rejects.toThrow('资源版本不匹配');
  });
  it('资源429时等待Retry-After两秒，不做250ms快速重试；恢复后仍为真实引擎', async () => {
    const times: number[] = []; const cooldown: number[] = [];
    setupFetch(async url => {
      if (url.endsWith('manifest.json')) return new Response('limited', { status: 429 });
      if (url.endsWith('.wasm')) {
        times.push(Date.now());
        if (times.length === 1) return new Response('limited', { status: 429, headers: { 'Retry-After': '2' } });
      }
      return realAsset(url);
    });
    const session = await createMicropolisBrowserSession(undefined, ms => cooldown.push(ms));
    try {
      expect(session.fallback).not.toBe(true);
      expect(times).toHaveLength(2);
      expect(times[1] - times[0]).toBeGreaterThanOrEqual(2000);
      expect(cooldown[0]).toBe(2000);
      expect(cooldown.at(-1)).toBe(0);
    } finally { session.dispose(); }
  }, 20_000);
  it('data429同样遵守等待时间，恢复后初始化真实城市', async () => {
    const times: number[] = [];
    setupFetch(async url => {
      if (url.endsWith('.data')) {
        times.push(Date.now());
        if (times.length === 1) return new Response('limited', { status: 429, headers: { 'Retry-After': '1' } });
      }
      return realAsset(url);
    });
    const session = await createMicropolisBrowserSession();
    try {
      expect(session.fallback).not.toBe(true);
      expect(times).toHaveLength(2);
      expect(times[1] - times[0]).toBeGreaterThanOrEqual(1000);
    } finally { session.dispose(); }
  }, 20_000);
  it('缺少Retry-After的429每次等待60秒，虚拟时钟验证四次上限', async () => {
    const data = new Uint8Array(await readFile(`${process.cwd()}/client/public/micropolis/micropolisengine.data`));
    let attempts = 0;
    setupFetch(async url => {
      if (url.endsWith('manifest.json')) return new Response('limited', { status: 429 });
      if (url.endsWith('.wasm')) { attempts += 1; return new Response('limited', { status: 429 }); }
      return new Response(data);
    });
    vi.useFakeTimers();
    const pending = createMicropolisBrowserSession().catch(error => error);
    await vi.advanceTimersByTimeAsync(0);
    expect(attempts).toBe(1);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(attempts).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(attempts).toBe(2);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(attempts).toBe(4);
    expect((await pending).message).toContain('已尝试 4 次');
  });
  it('manifest404不使用内置清单掩盖缺失文件', async () => {
    setupFetch(async () => new Response('not found', { status: 404 }));
    await expect(validateMicropolisBrowserAssets()).rejects.toThrow('HTTP 404');
  });
  it('服务要求超过一分钟的等待时停止自动重试，不提前请求', async () => {
    let attempts = 0;
    setupFetch(async url => {
      if (url.endsWith('manifest.json')) return new Response('limited', { status: 429 });
      if (url.endsWith('.wasm')) { attempts += 1; return new Response('limited', { status: 429, headers: { 'Retry-After': '120' } }); }
      return realAsset(url);
    });
    await expect(createMicropolisBrowserSession()).rejects.toThrow('已尝试 1 次');
    expect(attempts).toBe(1);
  });
});
