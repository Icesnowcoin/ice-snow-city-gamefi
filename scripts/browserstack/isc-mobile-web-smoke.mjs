#!/usr/bin/env node
/**
 * Ice Snow City BrowserStack real-device mobile-web smoke test.
 *
 * This is a functional smoke test, not the final FPS gate. It intentionally
 * fails when the page shows the WASM blocked state; it never accepts fallback
 * or dashboard-only output as a passing game session.
 *
 * Required for a real run:
 *   BROWSERSTACK_USERNAME
 *   BROWSERSTACK_ACCESS_KEY
 *
 * Optional:
 *   ISC_GAME_URL=https://icesnowbg-qmt32hr7.manus.space/game
 *   BS_DEVICE_SET=android|ios|both (default: both)
 *   BS_ANDROID_DEVICE=Google Pixel 8
 *   BS_ANDROID_OS=14.0
 *   BS_IOS_DEVICE=iPhone 15
 *   BS_IOS_OS=17
 *   BS_BUILD=ice-snow-city-mobile-web
 *   BS_LOCAL=true (only when testing a local/private URL, with BrowserStack Local)
 *   BS_LOCAL_IDENTIFIER=ice-snow-city-local
 *
 * Usage:
 *   pnpm test:browserstack -- --dry-run
 *   BROWSERSTACK_USERNAME=... BROWSERSTACK_ACCESS_KEY=... pnpm test:browserstack
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { chromium } from 'playwright';

const DEFAULT_URL = 'https://icesnowbg-qmt32hr7.manus.space/game';
const ARTIFACT_DIR = path.resolve('artifacts/browserstack');
const timeoutMs = Number(process.env.BS_TIMEOUT_MS || 90_000);
const requestedSet = (process.env.BS_DEVICE_SET || 'both').toLowerCase();
const dryRun = process.argv.includes('--dry-run');

const devices = {
  android: {
    id: 'android',
    deviceName: process.env.BS_ANDROID_DEVICE || 'Google Pixel 8',
    os: 'android',
    os_version: process.env.BS_ANDROID_OS || '14.0',
    browser: 'chrome',
  },
  ios: {
    id: 'ios',
    deviceName: process.env.BS_IOS_DEVICE || 'iPhone 15',
    os: 'ios',
    os_version: process.env.BS_IOS_OS || '17',
    browser: 'safari',
  },
};

function selectedDevices() {
  if (requestedSet === 'android') return [devices.android];
  if (requestedSet === 'ios') return [devices.ios];
  if (requestedSet === 'both') return [devices.android, devices.ios];
  throw new Error(`BS_DEVICE_SET must be android, ios, or both; received ${requestedSet}`);
}

function gameUrl() {
  const url = new URL(process.env.ISC_GAME_URL || DEFAULT_URL);
  url.searchParams.set('skipSplash', '1');
  url.searchParams.set('browserstackSmoke', '1');
  return url.toString();
}

function capabilities(device) {
  const build = process.env.BS_BUILD || `ice-snow-city-mobile-web-${new Date().toISOString().slice(0, 10)}`;
  return {
    deviceName: device.deviceName,
    os: device.os,
    os_version: device.os_version,
    browser: device.browser,
    browser_version: process.env.BS_BROWSER_VERSION || 'latest',
    'browserstack.username': process.env.BROWSERSTACK_USERNAME,
    'browserstack.accessKey': process.env.BROWSERSTACK_ACCESS_KEY,
    project: 'Ice Snow City',
    build,
    name: `Micropolis playable city smoke · ${device.id}`,
    buildTag: 'real-device-smoke',
    'browserstack.debug': 'true',
    'browserstack.console': 'errors',
    'browserstack.networkLogs': 'true',
    'browserstack.video': 'true',
    'browserstack.interactiveDebugging': 'true',
    'browserstack.playwrightVersion': '1.latest',
    'client.playwrightVersion': '1.latest',
    ...(process.env.BS_LOCAL === 'true'
      ? {
          'browserstack.local': 'true',
          'browserstack.localIdentifier': process.env.BS_LOCAL_IDENTIFIER || 'ice-snow-city-local',
        }
      : {}),
  };
}

function redactCapabilities(caps) {
  return Object.fromEntries(
    Object.entries(caps).map(([key, value]) => [
      key,
      /username|accessKey/i.test(key) ? (value ? '[configured]' : '[missing]') : value,
    ]),
  );
}

function smokeUrlWithNonce(url, deviceId) {
  const result = new URL(url);
  result.searchParams.set('deviceSmoke', deviceId);
  return result.toString();
}

async function markSession(page, status, reason) {
  const payload = {
    action: 'setSessionStatus',
    arguments: { status, reason: String(reason || '').slice(0, 700) },
  };
  try {
    await page.evaluate(() => {}, `browserstack_executor: ${JSON.stringify(payload)}`);
  } catch (error) {
    console.warn(`Could not mark BrowserStack session: ${error.message}`);
  }
}

async function collectFrameSample(page) {
  return page.evaluate(() => {
    const frames = performance.getEntriesByType('paint');
    return {
      navigationMs: Math.round(performance.now()),
      paintEntries: frames.length,
      canvasCount: document.querySelectorAll('canvas').length,
    };
  });
}

async function runSmoke(device) {
  const caps = capabilities(device);
  const wsEndpoint = `wss://cdp.browserstack.com/playwright?caps=${encodeURIComponent(JSON.stringify(caps))}`;
  let browser;
  let page;
  const errors = [];
  try {
    browser = await chromium.connect({ wsEndpoint, timeout: timeoutMs });
    const context = await browser.newContext({
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
    });
    page = await context.newPage();
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console: ${message.text()}`);
    });

    await page.goto(smokeUrlWithNonce(gameUrl(), device.id), {
      waitUntil: 'domcontentloaded',
      timeout: timeoutMs,
    });

    const canvas = page.getByLabel('可拖拽的城市网格地图');
    const blocked = page.getByRole('alert').filter({ hasText: '无法启动真实城市模拟' });
    await Promise.race([
      canvas.waitFor({ state: 'visible', timeout: timeoutMs }),
      blocked.waitFor({ state: 'visible', timeout: timeoutMs }),
    ]).catch(() => {});

    if (await blocked.count()) {
      throw new Error(`真实 WASM 被阻断：${(await blocked.first().innerText()).replace(/\s+/g, ' ').trim()}`);
    }
    await canvas.waitFor({ state: 'visible', timeout: 10_000 });
    const box = await canvas.boundingBox();
    if (!box || box.width < 250 || box.height < 160) {
      throw new Error(`城市网格画布尺寸异常：${JSON.stringify(box)}`);
    }

    const toolbar = page.getByRole('toolbar', { name: '城市建设工具' });
    await toolbar.waitFor({ state: 'visible', timeout: 10_000 });
    for (const label of ['道路', '住宅区', '商业区', '工业区', '提供水泵站', '电网', '水管']) {
      const button = toolbar.getByRole('button', { name: new RegExp(label) }).first();
      if (!(await button.count())) throw new Error(`缺少建设工具：${label}`);
      if (await button.isDisabled()) throw new Error(`建设工具被禁用：${label}`);
    }

    await page.getByRole('button', { name: '住宅区' }).click();
    await page.getByRole('button', { name: '商业区' }).click();
    await page.getByRole('button', { name: '工业区' }).click();

    const before = await collectFrameSample(page);
    const startX = box.x + box.width * 0.45;
    const startY = box.y + box.height * 0.52;
    await page.touchscreen.tap(startX, startY);
    await page.touchscreen.tap(startX + 70, startY + 25);
    await page.waitForTimeout(600);
    const after = await collectFrameSample(page);

    const feedback = page.getByRole('status').last();
    if (!(await feedback.count())) throw new Error('缺少建造反馈状态栏');
    const feedbackText = (await feedback.innerText()).replace(/\s+/g, ' ').trim();
    if (!feedbackText) throw new Error('建造反馈为空，无法确认点击被游戏接收');

    await canvas.hover();
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 55, startY + 20, { steps: 5 });
    await page.mouse.up();
    await page.getByRole('button', { name: /查看供电供水覆盖|收起覆盖说明/ }).click();

    if (errors.length) throw new Error(`浏览器运行时错误：${errors.join(' | ')}`);

    const result = {
      status: 'passed',
      device: device.id,
      deviceName: device.deviceName,
      os: device.os,
      osVersion: device.os_version,
      browser: device.browser,
      url: page.url(),
      canvas: box,
      feedback: feedbackText,
      frameProbe: { before, after },
      note: '功能烟测通过；此结果不等同于正式 FPS/内存性能门禁。',
    };
    await markSession(page, 'passed', '真实 WASM 城市场景、核心建设工具、点按和拖拽烟测通过。');
    return result;
  } catch (error) {
    if (page) {
      await page.screenshot({ path: path.join(ARTIFACT_DIR, `${device.id}-failure.png`), fullPage: true }).catch(() => {});
      await markSession(page, 'failed', error.message);
    }
    return {
      status: 'failed',
      device: device.id,
      deviceName: device.deviceName,
      os: device.os,
      osVersion: device.os_version,
      browser: device.browser,
      error: error.message,
    };
  } finally {
    await browser?.close().catch(() => {});
  }
}

async function main() {
  await fs.mkdir(ARTIFACT_DIR, { recursive: true });
  const selected = selectedDevices();
  const plan = selected.map((device) => ({ device, capabilities: redactCapabilities(capabilities(device)) }));
  if (dryRun) {
    console.log(JSON.stringify({ mode: 'dry-run', url: gameUrl(), plan }, null, 2));
    return;
  }
  if (!process.env.BROWSERSTACK_USERNAME || !process.env.BROWSERSTACK_ACCESS_KEY) {
    throw new Error('缺少 BROWSERSTACK_USERNAME 或 BROWSERSTACK_ACCESS_KEY；使用 --dry-run 可先检查配置。');
  }

  const results = [];
  for (const device of selected) {
    console.log(`Running ${device.id}: ${device.deviceName} / ${device.os_version} / ${device.browser}`);
    results.push(await runSmoke(device));
  }
  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    source: 'browserstack-real-mobile-web',
    functionalSmoke: true,
    results,
  };
  await fs.writeFile(path.join(ARTIFACT_DIR, 'mobile-web-smoke.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
  if (results.some((result) => result.status !== 'passed')) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 2;
});
