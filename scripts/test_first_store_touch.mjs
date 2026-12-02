import { chromium } from 'playwright';
import express from 'express';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { writeFileSync, mkdirSync } from 'node:fs';
const out=resolve('reports/first-store'); mkdirSync(out,{recursive:true});
const app=express(); app.use(express.static(resolve('dist/public')));
app.get('/api/trpc/auth.me',(_q,r)=>r.json({result:{data:{json:null}}}));
app.get('*',(_q,r)=>r.sendFile(resolve('dist/public/index.html')));
const server=await new Promise(done=>{const s=app.listen(0,'127.0.0.1',()=>done(s));});
const url=`${process.env.ISC_LEVEL_BASE_URL || `http://127.0.0.1:${server.address().port}`}/game/first-store`;
const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
const key='ice-snow-city:first-store-level:v1';
const results=[];
try {
 for(const [width,height] of [[844,390],[667,375]]) {
  const ctx=await browser.newContext({viewport:{width,height},isMobile:true,hasTouch:true,deviceScaleFactor:2});
  const page=await ctx.newPage(); const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(url,{waitUntil:"commit",timeout:60000}); await page.getByRole('button',{name:/修复电网/}).waitFor();
  await page.locator('.first-store-pause').click();
  const canvas=page.locator('.isc-micropolis-city__canvas');
  const xBefore=Number(await canvas.getAttribute('data-viewport-x'));
  const bounds=await canvas.boundingBox();
  const cdp=await ctx.newCDPSession(page);
  const start={x:bounds.x+bounds.width*.4,y:bounds.y+bounds.height*.5};
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[start]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:start.x+85,y:start.y+20}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await page.waitForTimeout(100);
  const xAfter=Number(await canvas.getAttribute('data-viewport-x'));
  assert.notEqual(xBefore,xAfter,'Single-finger drag pans viewport');
  assert.equal(await page.locator('.first-store-plan').count(),0,'Drag does not create a construction plan');
  assert.equal(JSON.parse(JSON.parse(await page.evaluate(k=>localStorage.getItem(k),key)).city).funds,500);
  // Return to neighbourhood view, then tap an actual gap tile via touch input.
  await page.getByRole('button',{name:'恢复街区视角',exact:true}).click();
  const v=await canvas.evaluate(c=>({x:Number(c.dataset.viewportX),y:Number(c.dataset.viewportY),z:Number(c.dataset.viewportZoom),r:c.getBoundingClientRect().toJSON()}));
  await page.touchscreen.tap(v.r.x+v.r.width/2+(58.5-v.x)*16*v.z,v.r.y+v.r.height/2+(46.5-v.y)*16*v.z);
  await page.getByRole('button',{name:'确认施工',exact:true}).waitFor();
  await page.getByRole('button',{name:'取消施工',exact:true}).click();
  assert.equal(JSON.parse(JSON.parse(await page.evaluate(k=>localStorage.getItem(k),key)).city).funds,500);
  // A second page updates the same city; the stale first page must not overwrite it.
  const other=await ctx.newPage();await other.goto(url,{waitUntil:"commit",timeout:60000});await other.getByRole('button',{name:/修复电网/}).waitFor();
  await other.locator('.first-store-pause').click();
  await other.getByRole('button',{name:/修复电网/}).click();await other.getByRole('button',{name:'确认施工',exact:true}).click();
  const newSave=await other.evaluate(k=>localStorage.getItem(k),key);
  await page.getByRole('button',{name:/修复电网/}).click();await page.getByRole('button',{name:'确认施工',exact:true}).click();
  await page.getByRole('button',{name:'读取最新存档',exact:true}).waitFor();
  assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),newSave);
  assert.equal(errors.length,0,errors.join('\n'));
  results.push({width,height,DPR:2,singleFingerDragPassed:true,mapGapTouchPreviewPassed:true,cancelNoCostPassed:true,stalePageCannotOverwrite:true,pageErrors:errors});
  await ctx.close();
 }
 writeFileSync(resolve(out,'touch-acceptance.json'),JSON.stringify({testedAt:new Date().toISOString(),environment:'Chromium touch emulation, NOT a real phone',results},null,2));
 console.log('[FIRST_STORE_TOUCH] PASS',JSON.stringify(results));
} finally {await browser.close();server.close();}
