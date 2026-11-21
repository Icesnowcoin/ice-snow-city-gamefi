import { chromium } from 'playwright';
import express from 'express';
import { writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { runGameplayAcceptance } from './micropolis_browser_acceptance.mjs';

const root = process.cwd();
const output = resolve(process.env.ISC_PERF_OUTPUT || '/tmp/isc-performance.json');
const sampleMs = Number(process.env.ISC_PERF_SAMPLE_MS || 10000);
const cpuRate = Number(process.env.ISC_PERF_CPU_RATE || 4);
const profileEnabled = process.env.ISC_PERF_PROFILE === '1';
if (!Number.isFinite(sampleMs) || sampleMs < 1000 || !Number.isFinite(cpuRate) || cpuRate < 1) throw new Error('Invalid sample duration or CPU throttle rate');
const app = express();
app.use(express.static(resolve(root, 'dist/public')));
app.get('/api/trpc/auth.me', (_req, res) => res.json({ result: { data: { json: null } } }));
app.get('*', (_req, res) => res.sendFile(resolve(root, 'dist/public/index.html')));
if (!existsSync(resolve(root, 'dist/public/index.html'))) throw new Error('Run pnpm build before measuring');
const server = await new Promise((done) => { const server = app.listen(0, '127.0.0.1', () => done(server)); });
const url = process.env.ISC_PERF_URL || `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
  const results = [];
  for (const scenario of [{ name: 'day', gameTime: 2160, coverage: false }, { name: 'night', gameTime: 0, coverage: false }, { name: 'night-coverage', gameTime: 0, coverage: true }].filter(s => !process.env.ISC_PERF_SCENARIO || s.name === process.env.ISC_PERF_SCENARIO)) {
    const context = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuRate });
    await cdp.send('Performance.enable');
    await page.addInitScript(({ gameTime }) => {
      const save = { version: 1, districtId: 'commercial', gameTime, virtualAssets: 0, resources: { cycle: 0, water: 100, energy: 100, workforce: 100, goods: 100, pendingIsc: 0, collectedIsc: 0, wellbeing: 80 }, levels: {}, operating: {}, visits: [] };
      if (!localStorage.getItem('ice-snow-city-gameplay-v1')) localStorage.setItem('ice-snow-city-gameplay-v1', JSON.stringify(save));
      const perf = window.__iscPerf = { drawImage: 0, clearRect: 0, radialGradient: 0, linearGradient: 0, idbWrites: 0, localWrites: 0, frames: [], longTasks: [], timer900: 0 };
      for (const name of ['drawImage', 'clearRect', 'createRadialGradient', 'createLinearGradient']) {
        const original = CanvasRenderingContext2D.prototype[name];
        const key = ({ createRadialGradient: 'radialGradient', createLinearGradient: 'linearGradient' })[name] || name;
        CanvasRenderingContext2D.prototype[name] = function(...args) { perf[key]++; return original.apply(this, args); };
      }
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function(...args) { perf.idbWrites++; return put.apply(this, args); };
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function(...args) { perf.localWrites++; return set.apply(this, args); };
      const timeout = window.setTimeout;
      window.setTimeout = function(fn, delay, ...args) { if (delay === 900) perf.timer900++; return timeout(fn, delay, ...args); };
      try { new PerformanceObserver((list) => perf.longTasks.push(...list.getEntries().map((e) => e.duration))).observe({ type: 'longtask', buffered: false }); } catch {}
      let previous;
      const frame = (now) => { if (previous !== undefined) perf.frames.push(now - previous); previous = now; requestAnimationFrame(frame); };
      requestAnimationFrame(frame);
    }, scenario);
    const start = Date.now();
    await page.goto(`${url}/game`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const splash = page.getByRole('button', { name: '进入游戏', exact: true });
    if (await splash.count()) await splash.click();
    await page.waitForFunction(() => { const tool = document.querySelector('.isc-micropolis-city__toolbar button'); return tool && !tool.disabled && !document.querySelector('[data-testid="micropolis-wasm-error"]'); }, null, { timeout: 60000 });
    await page.waitForTimeout(750);
    const startupMs = Date.now() - start;
    if (scenario.coverage) await page.getByRole('button', { name: '查看供电供水覆盖', exact: true }).click();
    if (process.env.ISC_PERF_DIAGNOSTIC_CSS) await page.addStyleTag({ content: process.env.ISC_PERF_DIAGNOSTIC_CSS });
    if (process.env.ISC_PERF_TRACE) await cdp.send('Tracing.start', {categories: 'devtools.timeline,toplevel,blink,cc,renderer.scheduler,gpu', transferMode: 'ReturnAsStream'});
    if (profileEnabled) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.start'); }
    const before = await cdp.send('Performance.getMetrics');
    await page.evaluate(() => { const p = window.__iscPerf; for (const key of Object.keys(p)) p[key] = Array.isArray(p[key]) ? [] : 0; });
    await page.waitForTimeout(sampleMs);
    const after = await cdp.send('Performance.getMetrics');
    const { profile } = profileEnabled ? await cdp.send('Profiler.stop') : { profile: { nodes: [] } };
    if (process.env.ISC_PERF_TRACE) {
      const complete = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve));
      await cdp.send('Tracing.end');
      const { stream } = await complete;
      let trace = ''; let chunk;
      do { chunk = await cdp.send('IO.read', {handle: stream}); trace += chunk.data; } while (!chunk.eof);
      await cdp.send('IO.close', {handle: stream});
      writeFileSync(process.env.ISC_PERF_TRACE, trace);
      const timings = new Map();
      for (const event of JSON.parse(trace).traceEvents) if(event.ph==='X') timings.set(event.name, (timings.get(event.name)||0)+(event.dur||0));
      console.log('[ISC_TRACE]', [...timings.entries()].sort((a,b)=>b[1]-a[1]).slice(0,20));
    }
    const cpuHotspots = profile.nodes.filter(n=>n.hitCount).sort((a,b)=>b.hitCount-a.hitCount).slice(0,12).map(n=>({function:n.callFrame.functionName,url:n.callFrame.url.split('/').pop(),samples:n.hitCount}));
    const metrics = await page.evaluate(() => {
      const p = window.__iscPerf; const frames = p.frames.slice().sort((a,b)=>a-b);
      const percentile = (q) => frames[Math.min(frames.length - 1, Math.floor(frames.length*q))] || 0;
      return { ...p, frames: undefined, longTasks: undefined, frameCount: frames.length, frameP50Ms: percentile(.5), frameP95Ms: percentile(.95), frameP99Ms: percentile(.99), longTaskCount: p.longTasks.length, longTaskTotalMs: p.longTasks.reduce((a,b)=>a+b,0), maxLongTaskMs: Math.max(0,...p.longTasks), canvasSize: (()=>{const c=document.querySelector('.isc-micropolis-city__canvas');const r=c.getBoundingClientRect();return {width:r.width,height:r.height}})(), assets: performance.getEntriesByType('resource').filter(e=>e.initiatorType==='script'||/wasm|\.data/.test(e.name)).map(e=>({url:new URL(e.name).pathname,bytes:e.decodedBodySize,transfer:e.transferSize})) };
    });
    const metric = (list, name) => list.metrics.find((m) => m.name === name)?.value || 0;
    const result = { scenario: scenario.name, startupMs, sampleMs, cpuRate, taskTimeMs: (metric(after,'TaskDuration')-metric(before,'TaskDuration'))*1000, jsHeapMiB: metric(after,'JSHeapUsedSize')/1048576, ...metrics, cpuHotspots, errors };
    if (process.env.ISC_PERF_ACCEPTANCE === '1') result.gameplay = await runGameplayAcceptance(page, cdp, scenario.name, resolve(output, '..', 'isc-gameplay-screenshots'));
    results.push(result);
    console.log(`[ISC_PERF] ${scenario.name}: startup=${startupMs}ms mainThread=${result.taskTimeMs.toFixed(0)}ms/${sampleMs}ms p95=${result.frameP95Ms.toFixed(1)}ms drawImage=${result.drawImage} simSchedules=${result.timer900} idbWrites=${result.idbWrites} longTasks=${result.longTaskCount}`);
    await context.close();
  }
  mkdirSync(resolve(output, '..'), { recursive: true });
  writeFileSync(output, JSON.stringify({ measuredAt: new Date().toISOString(), method: 'Production build; headless Chromium; 844x390 DPR2; desktop CPU throttling, NOT physical phone; instrumented Canvas/IDB', profileEnabled, diagnosticCss: process.env.ISC_PERF_DIAGNOSTIC_CSS || null, results }, null, 2)+'\n');
  console.log(`[ISC_PERF] written ${output}`);
  if (results.some((r) => r.errors.length)) process.exitCode = 1;
  // Budgets are opt-in: a desktop CPU throttle is not a physical-phone FPS guarantee.
  const p95Budget = Number(process.env.ISC_PERF_MAX_P95_MS || Infinity);
  const taskRatioBudget = Number(process.env.ISC_PERF_MAX_TASK_RATIO || Infinity);
  for (const result of results) {
    if (result.frameP95Ms > p95Budget || result.taskTimeMs / sampleMs > taskRatioBudget) {
      console.error(`[ISC_PERF_FAIL] ${result.scenario} exceeded configured performance budget`);
      process.exitCode = 1;
    }
  }
} finally { await browser?.close(); await new Promise((done) => server.close(done)); }
