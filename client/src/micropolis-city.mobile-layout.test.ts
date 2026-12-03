import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { parse } from 'postcss';
import { afterEach, describe, expect, it, vi } from 'vitest';
import GameHub from './components/game/GameHub';
import { MICROPOLIS_TOOLS } from './game/micropolis/micropolisBridge';

vi.mock('./components/game/MicropolisCityScene', () => ({
  default: () => createElement('section', { 'data-testid': 'playable-city' }),
}));

const readSource = (path: string) => readFileSync(join(process.cwd(), 'client', path), 'utf8');
const stylesheet = readSource('src/micropolis-city.css');
const shellStylesheet = readSource('src/index.css');
const layoutSource = readSource('src/components/layout/GameLayout.tsx');
const sceneSource = readSource('src/components/game/MicropolisCityScene.tsx');
const cityCss = parse(stylesheet);
const shellCss = parse(shellStylesheet);
const cityMode = '.game-hub-mobile[data-play-mode="city-simulation"]';

function declarations(css: ReturnType<typeof parse>, selector: string) {
  const values: Record<string, string> = {};
  css.walkRules((rule) => {
    if (!rule.selectors.includes(selector)) return;
    rule.walkDecls((declaration) => { values[declaration.prop] = declaration.value; });
  });
  return values;
}
const city = (selector: string) => declarations(cityCss, selector);
const shell = (selector: string) => declarations(shellCss, selector);

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.useRealTimers();
});

describe('Micropolis map-first mobile layout', () => {
  it('labels the Chinese app correctly and protects live game nodes from automatic translation', () => {
    const html = readSource('index.html');
    expect(html).toContain('<html lang="zh-CN" translate="no" class="notranslate">');
    expect(html).toContain('<meta name="google" content="notranslate" />');
    expect(sceneSource).toContain('translate="no"');
    expect(sceneSource).toContain('className="isc-micropolis-city__feedback-message">{feedback}</span>');
  });

  it('keeps the visible selected-tool instruction, grid and result marker transparent to input', () => {
    for (const selector of ['.isc-micropolis-city__tool-hint', '.isc-micropolis-city__build-grid', '.isc-micropolis-city__action-marker']) {
      expect(city(selector)['pointer-events']).toBe('none');
    }
    expect(city('.isc-micropolis-city__tool-hint')['font-size']).toBe('.7rem');
    expect(city('.isc-micropolis-city__build-grid').inset).toBe('0');
  });

  it('uses the actual Safari dynamic viewport and a full map behind floating chrome', () => {
    expect(shell('.game-immersive-shell')).toMatchObject({ height: '100dvh', overflow: 'hidden' });
    expect(shell('.game-hub-mobile')).toMatchObject({ height: '100dvh', 'min-height': '0' });
    expect(layoutSource).toContain('game-immersive-shell h-dvh w-full');
    expect(layoutSource).not.toContain('game-immersive-shell h-screen');
    expect(shell(`${cityMode} .isc-game-content`)).toMatchObject({ position: 'absolute', inset: '0', padding: '0' });
    expect(city('.isc-micropolis-city__map-wrap')).toMatchObject({ position: 'absolute', inset: '0' });
    expect(city('.isc-micropolis-city__toolbar').position).toBe('absolute');
    expect(city('.isc-micropolis-city__feedback').position).toBe('absolute');
  });

  it('protects floating controls with all safe-area insets without padding away the world', () => {
    const root = city('.isc-micropolis-city');
    for (const side of ['left', 'right', 'top', 'bottom']) {
      expect(root[`--city-ui-${side}`]).toContain(`env(safe-area-inset-${side}, 0px)`);
    }
    expect(city('.isc-micropolis-city__toolbar').inset).toContain('var(--city-toolbar-bottom)');
    expect(city('.isc-micropolis-city__construction')['max-width']).toContain('var(--city-ui-left)');
    expect(shell(`${cityMode} .isc-game-header`).inset).toContain('env(safe-area-inset-top, 0px)');
    expect(city('.isc-micropolis-city__map-wrap').inset).toBe('0');
  });

  it('keeps a thin translucent winter HUD and lets empty header space receive map input', () => {
    expect(city('.isc-micropolis-city__topbar > div').display).toBe('none');
    expect(city('.isc-micropolis-city__stats')).toMatchObject({ display: 'flex', width: 'max-content', 'min-height': '32px', 'border-radius': '999px' });
    expect(city('.isc-micropolis-city__stats b').display).toBeUndefined();
    expect(city('.isc-micropolis-city')['--city-divider']).toContain('248 241 226');
    expect(shell(`${cityMode} .isc-game-header`)).toMatchObject({ height: '44px', background: 'transparent', 'pointer-events': 'none' });
    expect(shell(`${cityMode} .isc-game-header > *`)).toMatchObject({ 'pointer-events': 'auto', 'border-radius': '999px', 'backdrop-filter': 'blur(12px)', '-webkit-backdrop-filter': 'blur(12px)' });
    expect(shell(`${cityMode} .isc-game-header__time`)['min-height']).toBe('30px');
    expect(shell(`${cityMode} .isc-game-header__funds`)['min-height']).toBe('30px');
  });

  it('retains time, live ISC, first-level and wallet destinations in the actual GameHub DOM', () => {
    vi.useFakeTimers();
    window.localStorage.clear();
    render(createElement(GameHub));
    expect(screen.getByTestId('playable-city')).toBeInTheDocument();
    expect(screen.getByTestId('isc-balance')).toHaveTextContent('ISC 0');
    expect(screen.getByLabelText(/城市时间 \d{2}:\d{2}/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '首关 · 第一家店开张' })).toHaveAttribute('href', '/game/first-store');
    expect(screen.getByRole('link', { name: '打开钱包' })).toHaveAttribute('href', '/wallet');
    for (const selector of ['.first-store-entry', '.isc-game-header__wallet']) {
      expect(shell(`${cityMode} .isc-game-header :is(.first-store-entry, .isc-game-header__wallet)`)['min-height']).toBe('44px');
      expect(document.querySelector(selector)).toBeInTheDocument();
    }
  });

  it('uses a single 52px scroll rail with 44px targets rather than eleven stretched cards', () => {
    expect(city('.isc-micropolis-city')['--city-toolbar-height']).toBe('52px');
    expect(city('.isc-micropolis-city__toolbar')).toMatchObject({ display: 'flex', height: 'var(--city-toolbar-height)', 'overflow-x': 'auto', 'overflow-y': 'hidden', 'scroll-snap-type': 'x proximity' });
    expect(city('.isc-micropolis-city__toolbar button')).toMatchObject({ flex: '0 0 auto', 'min-width': '76px', 'min-height': '44px', height: '44px', 'grid-template-rows': 'auto auto' });
    expect(city('.isc-micropolis-city__toolbar button svg')['grid-row']).toBe('1 / 3');
    // The authored rail remains compact even on short landscape Safari viewports.
    const target = Number.parseFloat(city('.isc-micropolis-city__toolbar button')['min-height']);
    const rail = Number.parseFloat(city('.isc-micropolis-city')['--city-toolbar-height']);
    expect(target).toBeGreaterThanOrEqual(44);
    expect(rail).toBeLessThanOrEqual(56);
  });

  it('retains all eleven existing tools, visible prices, free view mode and explicit build confirmation', () => {
    const tools = ['query', ...MICROPOLIS_TOOLS.filter(item => item.id !== 'waterPump' && item.id !== 'waterPipe').map(item => item.id)];
    expect(tools).toEqual(['query', 'road', 'residential', 'commercial', 'industrial', 'park', 'police', 'fire', 'coal', 'powerLine', 'bulldoze']);
    expect(sceneSource).toContain('buildTools.map(item =>');
    expect(sceneSource).toContain("item.id === 'query' ? '不扣款' : `$${item.cost}`");
    expect(sceneSource).toMatch(/const \[tool, setTool\] = useState<[^>]+>\('query'\)/);
    expect(sceneSource).toContain('aria-label="确认建造"');
    const price = city('.isc-micropolis-city__toolbar button small');
    expect(price).toMatchObject({ display: 'block', 'font-size': '.6rem', 'white-space': 'nowrap' });
    expect(price.opacity).not.toBe('0');
    expect(price.visibility).not.toBe('hidden');
    expect(city('.isc-micropolis-city__construction span')['font-size']).toBe('.65rem');
    const hiddenToolbarRules: string[] = [];
    cityCss.walkRules((rule) => {
      rule.walkDecls('display', (declaration) => {
        if (declaration.value === 'none' && rule.selector.includes('__toolbar')) hiddenToolbarRules.push(rule.selector);
      });
    });
    expect(hiddenToolbarRules).toHaveLength(2); // Scrollbar + the blocking-error rule, never a tool/price.
    expect(hiddenToolbarRules.every(selector => selector.includes('::-webkit-scrollbar') || selector.includes('.is-blocked'))).toBe(true);
  });

  it('keeps optional water/finance details scrollable and every interactive map control at least 44px', () => {
    expect(city('.isc-micropolis-city__utility-hud').width).toBe('auto');
    expect(city('.isc-micropolis-city__utility-hud.is-expanded')['overflow-y']).toBe('auto');
    expect(city('.isc-micropolis-city__economy')).toMatchObject({ position: 'absolute', 'overflow-y': 'auto' });
    for (const selector of ['.isc-micropolis-city__pause', '.isc-micropolis-city__finance-toggle', '.isc-micropolis-city__utility-hud > button', '.isc-micropolis-city__economy-actions button', '.isc-micropolis-city__viewport-controls button', '.isc-micropolis-city__construction button']) {
      expect(city(selector)['min-height']).toBe('44px');
    }
    expect(city('.isc-micropolis-city__viewport-controls button')['min-width']).toBe('44px');
    expect(city('.isc-micropolis-city__canvas')['touch-action']).toBe('none');
    expect(city('.isc-micropolis-city__placement')['pointer-events']).toBe('none');
  });

  it('keeps the landscape guard and standalone first-level controls above the safe-area rail', () => {
    expect(shell('.game-portrait-guard')).toMatchObject({ height: '100dvh', 'z-index': '90' });
    expect(shellStylesheet).toContain('@media (orientation: portrait) and (max-width: 767px)');
    expect(city('.isc-micropolis-city.is-first-store .isc-micropolis-city__map-wrap').inset).toBe('0');
    expect(city('.isc-micropolis-city.is-first-store .first-store-objective').top).toBe('var(--city-ui-top)');
    expect(city('.isc-micropolis-city.is-first-store .first-store-actions').bottom).toBe('var(--city-toolbar-bottom)');
    expect(city('.isc-micropolis-city.is-first-store .isc-micropolis-city__viewport-controls').bottom).toBe('auto');
    expect(city('.isc-micropolis-city.is-first-store .first-store-plan.isc-micropolis-city__construction').bottom).toBe('calc(var(--city-toolbar-bottom) + 5rem)');
  });

  it('preserves the existing day/night composition without changing lighting', () => {
    expect(stylesheet).toContain('.isc-micropolis-city__day-night, .isc-micropolis-city__lighting-canvas { will-change: opacity; }');
    expect(city('.isc-micropolis-city__day-night')['mix-blend-mode']).toBe('multiply');
    expect(city('.isc-micropolis-city__lighting-canvas')['mix-blend-mode']).toBe('screen');
  });

  it('gives blocking errors sole ownership, hiding every conflicting HUD and first-level overlay', () => {
    for (const selector of ['__toolbar', '__topbar', '__stats', '__finance-toggle', '__viewport-controls', '__utility-hud', '__economy', '__construction', '__phase', '__feedback']) {
      expect(city(`.isc-micropolis-city.is-blocked .isc-micropolis-city${selector}`).display).toBe('none');
    }
    for (const selector of ['.first-store-objective', '.first-store-actions']) {
      expect(city(`.isc-micropolis-city.is-blocked ${selector}`).display).toBe('none');
    }
    expect(city('.isc-micropolis-city__blocked')).toMatchObject({ 'overflow-y': 'auto', 'z-index': '12' });
    expect(city('.isc-micropolis-city__blocked-actions button')['min-height']).toBe('44px');
  });
});
