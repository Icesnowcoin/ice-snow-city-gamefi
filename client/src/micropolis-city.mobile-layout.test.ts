import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
const stylesheet = readFileSync(join(process.cwd(), 'client/src/micropolis-city.css'), 'utf8');
describe('Micropolis map-first mobile layout', () => {
  it('uses a full game map with overlapping tools, not stacked dashboard rows', () => {
    expect(stylesheet).toMatch(/\.isc-micropolis-city__map-wrap \{ position: absolute; inset: 0 0 1\.5rem;/);
    expect(stylesheet).toMatch(/\.isc-micropolis-city__toolbar \{ position: absolute;/);
    expect(stylesheet).toMatch(/\.isc-micropolis-city__feedback \{ position: absolute;/);
  });
  it('keeps the collapsed resource UI compact and reveals detail only on demand', () => {
    expect(stylesheet).toMatch(/\.isc-micropolis-city__utility-hud[^\n]*width: auto/);
    expect(stylesheet).toMatch(/\.isc-micropolis-city__utility-hud\.is-expanded[^\n]*overflow-y: auto/);
    expect(stylesheet).toMatch(/\.isc-micropolis-city__canvas[^\n]*touch-action: none/);
  });
  it('reduces the phone header and removes the duplicate title without dropping time or ISC', () => {
    expect(stylesheet).toContain('.isc-micropolis-city__topbar > div { display: none; }');
    expect(stylesheet).toContain('padding-top: calc(2.4rem + env(safe-area-inset-top))');
    expect(stylesheet).toContain('.isc-game-header__time');
    expect(stylesheet).toContain('.isc-game-header__funds');
  });
  it('keeps the optional ISC finance panel local to the map', () => {
    expect(stylesheet).toMatch(/\.isc-micropolis-city__economy \{ position: absolute;/);
    expect(stylesheet).toMatch(/\.isc-micropolis-city__finance-toggle[^\n]*min-height: 44px/);
    expect(stylesheet).toMatch(/\.isc-micropolis-city__economy-actions button[^\n]*min-height: 44px/);
  });
  it('has at least 44px touch targets and nonblocking construction footprints', () => {
    expect(stylesheet).toMatch(/\.isc-micropolis-city__viewport-controls button \{ min-width: 44px; min-height: 44px;/);
    expect(stylesheet).toMatch(/\.isc-micropolis-city__toolbar button[^\n]*min-height: 58px/);
    expect(stylesheet).toMatch(/\.isc-micropolis-city__placement[^\n]*pointer-events: none/);
    expect(stylesheet).toMatch(/\.isc-micropolis-city__construction button[^\n]*min-height: 44px/);
  });
  it('composites the changing day/night opacity without removing night effects', () => {
    expect(stylesheet).toContain('.isc-micropolis-city__day-night, .isc-micropolis-city__lighting-canvas { will-change: opacity; }');
    expect(stylesheet).toMatch(/\.isc-micropolis-city__day-night[^\n]*mix-blend-mode: multiply/);
    expect(stylesheet).toMatch(/\.isc-micropolis-city__lighting-canvas[^\n]*mix-blend-mode: screen/);
  });
  it('gives blocking errors sole ownership of the map, without fake default funds or overlapping tools', () => {
    const blocked = stylesheet.slice(stylesheet.indexOf('/* A blocking engine error'));
    expect(blocked).toContain('.isc-micropolis-city.is-blocked .isc-micropolis-city__toolbar');
    expect(blocked).toContain('.isc-micropolis-city.is-blocked .first-store-objective');
    expect(blocked).toContain('.isc-micropolis-city.is-blocked .first-store-actions { display: none; }');
    expect(blocked).toContain('.isc-micropolis-city__blocked { overflow-y: auto; }');
    expect(stylesheet).toMatch(/\.isc-micropolis-city__blocked-actions button[^\n]*min-height: 44px/);
  });
});
