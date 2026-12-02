import { spawnSync } from 'node:child_process';

const root = process.cwd();
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
const steps = [
  {
    name: 'Micropolis bridge regression tests',
    args: ['exec', 'vitest', 'run',
      'client/src/game/micropolis/micropolisHttpRecovery.test.ts',
      'server/_core/rateLimiter.test.ts',
      'server/_core/rateLimiter.middleware.test.ts',
      'server/_core/gameAssetRateLimit.test.ts',
      'client/src/game/micropolis/firstStoreLevel.test.ts',
      'client/src/game/micropolis/firstStoreLevel.boundaries.test.ts',
      'client/src/game/micropolis/micropolisBridge.test.ts',
      'client/src/game/micropolis/micropolisWasm.integration.test.ts',
      'client/src/game/micropolis/micropolisStarterTown.integration.test.ts',
      'client/src/game/micropolis/winterCityRenderer.test.ts',
      'client/src/game/micropolis/winterCityLighting.test.ts',
      'client/src/game/micropolis/winterCityArtAssets.test.ts',
      'client/src/game/micropolis/winterGroundArt.test.ts',
      'client/src/game/micropolis/cityConstruction.test.ts',
      'client/src/game/micropolis/micropolisPersistence.test.ts',
      'client/src/game/micropolis/cityFrameLoop.test.ts',
      'client/src/game/micropolis/cityViewport.test.ts',
      'client/src/game/micropolis/cityUtilityModel.test.ts',
      'client/src/game/micropolis/utilityNetwork.test.ts',
      'client/src/components/game/GameHub.test.tsx',
      'client/src/components/game/dayNight.test.ts',
      'client/src/components/game/nightLighting.test.ts',
      'client/src/components/game/trafficLighting.test.ts',
      'client/src/components/game/lightSpriteCache.test.ts',
      'client/src/components/game/MicropolisCityScene.errorLog.test.ts',
      'client/src/components/game/MicropolisCityScene.lifecycle.test.tsx',
      'client/src/micropolis-city.mobile-layout.test.ts',
      '--reporter=dot'],
  },
  {
    name: 'forced real WASM smoke test',
    args: ['test:micropolis-wasm'],
  },
  {
    name: 'TypeScript validation',
    args: ['check'],
  },
  {
    name: 'production build',
    args: ['build'],
  },
];

console.log('[MICROPOLIS_REGRESSION] starting stable WASM regression gate');
for (const step of steps) {
  console.log(`\n[MICROPOLIS_REGRESSION] ${step.name}`);
  const result = spawnSync(pnpm, step.args, {
    cwd: root,
    env: { ...process.env, CI: '1' },
    stdio: 'inherit',
  });
  if (result.error) {
    console.error(`[MICROPOLIS_REGRESSION_FAIL] ${step.name}: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`[MICROPOLIS_REGRESSION_FAIL] ${step.name} exited with ${result.status ?? 'unknown'}`);
    process.exit(result.status ?? 1);
  }
}
console.log('\n[MICROPOLIS_REGRESSION] passed: cache/hash, hard-timeout, retry, real WASM, build/refresh/save, TypeScript, production build');
