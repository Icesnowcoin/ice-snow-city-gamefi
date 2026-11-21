import { describe, expect, it } from 'vitest';
import { buildMicropolisErrorLog } from './MicropolisCityScene';

describe('Micropolis WASM error feedback', () => {
  it('builds a copyable diagnostic log with retry context', () => {
    const log = buildMicropolisErrorLog('wasm-retry-exhausted', 'memory access out of bounds', true, '2026-10-16-test');
    expect(log).toContain('Ice Snow City · MicropolisCore WASM 加载失败');
    expect(log).toContain('阶段：wasm-retry-exhausted');
    expect(log).toContain('错误：memory access out of bounds');
    expect(log).toContain('网络：在线');
    expect(log).toContain('WASM 缓存版本：2026-10-16-test');
    expect(log).toContain('重试策略：最多 4 次');
    expect(log).toContain('时间：');
  });

  it('records offline diagnostics distinctly', () => {
    const log = buildMicropolisErrorLog('browser-preflight', 'network unavailable', false, '2026-10-16-offline');
    expect(log).toContain('网络：离线');
    expect(log).toContain('WASM 缓存版本：2026-10-16-offline');
  });
});
