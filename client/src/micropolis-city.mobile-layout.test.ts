import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
const stylesheet = readFileSync(join(process.cwd(), 'client/src/micropolis-city.css'), 'utf8');
const landscape = stylesheet.slice(stylesheet.lastIndexOf('@media (orientation: landscape) and (max-height: 500px)'));
describe('Micropolis mobile landscape layout', () => {
  it('keeps the map as the primary game surface on short landscape screens', () => {
    expect(landscape).toMatch(/\.isc-micropolis-city__map-wrap \{ position: absolute; inset: 0 0 2\.1rem;/);
    expect(landscape).toMatch(/\.isc-micropolis-city__toolbar \{ position: absolute; inset: auto 0 1\.45rem;/);
    expect(landscape).toMatch(/\.isc-micropolis-city__feedback \{ position: absolute; inset: auto 0 0;/);
  });
  it('preserves touch-friendly map interaction and compact floating utility feedback', () => {
    expect(stylesheet).toMatch(/\.isc-micropolis-city__canvas[^\n]*touch-action: none/);
    expect(landscape).toMatch(/\.isc-micropolis-city__utility-hud \{ top: 2\.6rem; width: min\(13rem, 30vw\)/);
    expect(landscape).toMatch(/\.isc-micropolis-city__economy-actions button \{ min-height: 36px;/);
  });
  it('does not reserve the removed bottom navigation or duplicate a large city title', () => {
    expect(stylesheet).toContain('.game-hub-mobile[data-play-mode="city-simulation"] .isc-game-content { padding-bottom: env(safe-area-inset-bottom, 0px); }');
    expect(landscape).toContain('.isc-micropolis-city__topbar > div { display: none; }');
    expect(landscape).toMatch(/\.isc-micropolis-city__stats[^\n]*grid-template-columns: repeat\(3,/);
  });
  it('keeps the ISC actions in a local panel instead of another full-width map band', () => {
    for (const panel of ['topbar', 'stats', 'economy']) {
      expect(landscape).toContain(`.isc-micropolis-city__${panel} { position: absolute;`);
    }
    expect(landscape).toMatch(/\.isc-micropolis-city__economy[^\n]*left: auto; right: \.5rem; width: min\(19rem, 44vw\)/);
    expect(landscape).toContain('.isc-micropolis-city__economy-actions { width: 100%; }');
    expect(landscape).toMatch(/\.isc-micropolis-city__utility-hud\.is-expanded[^\n]*overflow-y: auto/);
  });
  it('keeps large zoom targets in a small floating group rather than shrinking the map', () => {
    expect(stylesheet).toMatch(/\.isc-micropolis-city__viewport-controls \{ position: absolute;/);
    expect(stylesheet).toMatch(/\.isc-micropolis-city__viewport-controls button \{ min-width: 44px; min-height: 44px;/);
    expect(landscape).toContain('.isc-micropolis-city__viewport-controls { top: 2.9rem; bottom: auto; }');
    expect(stylesheet).toContain('.isc-micropolis-city__economy-actions button.is-claim');
  });
});
