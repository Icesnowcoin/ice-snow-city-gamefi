import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runGameplayAcceptance } from './micropolis_browser_acceptance.mjs';

const url = process.env.ISC_VISUAL_URL || 'http://127.0.0.1:3010';
const out = resolve(process.env.ISC_VISUAL_OUTPUT || 'reports/winter-visual');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
const results = [];
try {
  for (const [name, width, height, gameTime, coverage] of [['day-844',844,390,2160,false],['day-667',667,375,2160,false],['night-844',844,390,0,false],['night-coverage',844,390,0,true]]) {
    console.log(`[WINTER_VISUAL] ${name}: loading real production WASM and artwork`);
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await context.newPage(); const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 }); await cdp.send('Performance.enable');
    await page.addInitScript(({gameTime}) => {
      // Configure only the existing world clock for day/night checks; NEVER write a map.
      localStorage.setItem('ice-snow-city-gameplay-v1', JSON.stringify({ version:1, districtId:'commercial', gameTime, virtualAssets:0, resources:{cycle:0,water:100,energy:100,workforce:100,goods:100,pendingIsc:0,collectedIsc:0,wellbeing:80},levels:{},operating:{},visits:[] }));
      window.__winterSeen = []; window.__winterFrames = [];
      const draw = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function(...args) {
        if (args[0] instanceof HTMLImageElement && args[0].src.includes('/manus-storage/public/')) window.__winterSeen.push(new URL(args[0].src).pathname);
        return draw.apply(this,args);
      };
      let last; const frame = now => { if(last!==undefined)window.__winterFrames.push(now-last);last=now;requestAnimationFrame(frame); };requestAnimationFrame(frame);
    }, {gameTime});
    await page.goto(`${url}/game`, {waitUntil:'commit',timeout:60000});
    await page.getByRole('button',{name:'进入游戏',exact:true}).click();
    await page.waitForFunction(() => {const b=document.querySelector('.isc-micropolis-city__toolbar button');return b&&!b.disabled;},null,{timeout:60000});
    await page.waitForFunction(() => document.querySelector('.isc-micropolis-city__canvas')?.dataset.winterArt==='4',null,{timeout:20000});
    await page.waitForTimeout(800);
    if(coverage) await page.getByRole('button',{name:'查看供电供水覆盖',exact:true}).click();
    const artwork = await page.evaluate(() => [...new Set(window.__winterSeen)]);
    assert.ok(artwork.some(path=>/cottage_/.test(path)), 'Actual native homes must draw the new sprite');
    assert.ok(!artwork.some(path=>/store_/.test(path)), 'Native cleared commercial zone is not dressed as an occupied store');
    if(gameTime===0) assert.ok(artwork.some(path=>/cottage-lights_/.test(path)), 'Powered native house uses aligned glass mask');
    const ui = await page.locator('.isc-micropolis-city__canvas').evaluate(c => {
      const r=c.getBoundingClientRect(); const t=document.querySelector('.isc-micropolis-city__toolbar'); const tr=t.getBoundingClientRect();
      return {canvasWidth:r.width,canvasHeight:r.height,innerHeight,toolbarHeight:tr.height,zoom:Number(c.dataset.viewportZoom),toolCount:t.querySelectorAll('button').length,minToolHeight:Math.min(...[...t.querySelectorAll('button')].map(b=>b.getBoundingClientRect().height))};
    });
    assert.equal(ui.canvasHeight,height); assert.equal(ui.zoom,2); assert.equal(ui.toolCount,11); assert.ok(ui.toolbarHeight<=54&&ui.minToolHeight>=44);
    const screenshot=resolve(out,`${name}.png`);await page.screenshot({path:screenshot});
    await page.evaluate(()=>window.__winterFrames=[]);const before=await cdp.send('Performance.getMetrics');await page.waitForTimeout(10000);const after=await cdp.send('Performance.getMetrics');
    const frames=await page.evaluate(()=>window.__winterFrames);frames.sort((a,b)=>a-b);
    const p95Ms=frames[Math.floor(frames.length*.95)]; const metric=(m,n)=>m.metrics.find(x=>x.name===n)?.value||0;
    const mainThreadBusyPct=100*(metric(after,'TaskDuration')-metric(before,'TaskDuration'))/(metric(after,'Timestamp')-metric(before,'Timestamp'));
    const gameplay=await runGameplayAcceptance(page,cdp,name,out);
    assert.equal(errors.length,0,errors.join('\n'));
    results.push({name,width,height,DPR:2,CPU:4,artwork,ui,screenshot,p95Ms,mainThreadBusyPct,budgetPassed:p95Ms<=75&&mainThreadBusyPct<=60,gameplay,pageErrors:errors});
    console.log(`[WINTER_VISUAL] ${name}: p95=${p95Ms.toFixed(1)}ms busy=${mainThreadBusyPct.toFixed(1)}%, artwork actually painted`);
    await context.close();
  }
  writeFileSync(resolve(out,'browser-acceptance.json'),JSON.stringify({testedAt:new Date().toISOString(),environment:'Complete production Express server, real Managed Storage images, real MicropolisCore WASM; Chromium touch/CPU emulation, NOT physical phone',results},null,2)+'\n');
  assert.ok(results.every(r=>r.budgetPassed),'Original 75ms/60% CPU4 performance budget');
  console.log('[WINTER_VISUAL] PASS');
} finally {await browser.close();}
