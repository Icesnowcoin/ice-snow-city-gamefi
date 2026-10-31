import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import initModule from '../client/src/game/micropolis/micropolisengine.js';

const root = resolve(process.cwd());
const assetDir = resolve(root, 'client/public/micropolis');
const wasmPath = resolve(assetDir, 'micropolisengine.wasm');
const dataPath = resolve(assetDir, 'micropolisengine.data');
// haight.cty is packed inside micropolisengine.data and is not a physical file.
const required = [wasmPath, dataPath];
for (const file of required) {
  if (!existsSync(file)) throw new Error(`[WASM_SMOKE_FAIL] missing asset: ${file}`);
}
if (!WebAssembly.validate(readFileSync(wasmPath))) throw new Error('[WASM_SMOKE_FAIL] WebAssembly.validate returned false');

const callbackNames = [
  'autoGoto', 'didGenerateMap', 'didLoadCity', 'didLoadScenario', 'didLoseGame', 'didSaveCity', 'didTool',
  'didWinGame', 'didntLoadCity', 'didntSaveCity', 'makeSound', 'newGame', 'saveCityAs', 'sendMessage',
  'showBudgetAndWait', 'showZoneStatus', 'simulateRobots', 'simulateChurch', 'startEarthquake', 'startGame',
  'startScenario', 'updateBudget', 'updateCityName', 'updateDate', 'updateDemand', 'updateEvaluation',
  'updateFunds', 'updateGameLevel', 'updateHistory', 'updateMap', 'updateOptions', 'updatePasses',
  'updatePaused', 'updateSpeed', 'updateTaxRate',
];

let engine;
let city;
let callback;
try {
  engine = await initModule({
    locateFile: (file) => resolve(assetDir, file),
    print: () => undefined,
    printErr: (message) => console.error(`[MicropolisCore] ${message}`),
  });
  if (typeof engine.Micropolis !== 'function') throw new Error('Micropolis constructor export missing');
  if (typeof engine.JSCallback !== 'function') throw new Error('JSCallback export missing');

  city = new engine.Micropolis();
  callback = new engine.JSCallback(Object.fromEntries(callbackNames.map((name) => [name, () => undefined])));
  city.setCallback(callback, {});
  city.init();
  city.loadCity('/cities/haight.cty');

  const heap = engine.HEAPU16 ?? new Uint16Array(engine.wasmMemory.buffer);
  const mapAddress = Number(city.getMapAddress());
  const mapBytes = Number(city.getMapSize());
  const mopAddress = Number(city.getMopAddress());
  const mopBytes = Number(city.getMopSize());
  if (mapAddress % 2 || mopAddress % 2 || mapAddress < 0 || mopAddress < 0) throw new Error('invalid map/mop address');
  const mapStart = mapAddress / 2;
  const mopStart = mopAddress / 2;
  if (mapStart + mapBytes / 2 > heap.length || mopStart + mopBytes / 2 > heap.length) throw new Error('map/mop view exceeds WASM heap');
  if (mapBytes <= 0 || mopBytes <= 0) throw new Error('empty map/mop view');

  city.setFunds(100000);
  city.simPaused = false;
  city.enableDisasters = false;
  const before = Number(city.totalFunds ?? 0);
  city.simTick();
  city.animateTiles();
  const after = Number(city.totalFunds ?? 0);
  if (!Number.isFinite(before) || !Number.isFinite(after)) throw new Error('simulation snapshot is not finite');

  console.log(JSON.stringify({
    validation: 'passed',
    fallback: false,
    engine: 'MicropolisCore WASM',
    world: `${engine.WORLD_W}x${engine.WORLD_H}`,
    mapBytes,
    mopBytes,
    fundsBeforeTick: before,
    fundsAfterTick: after,
  }, null, 2));
} catch (error) {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  console.error(`[WASM_SMOKE_FAIL] ${message}`);
  process.exitCode = 1;
} finally {
  try { city?.delete?.(); } catch (error) { console.error(`[WASM_SMOKE_CLEANUP_FAIL] ${String(error)}`); process.exitCode = 1; }
  // Do not delete callback before the native city; Micropolis retains the callback pointer.
}
