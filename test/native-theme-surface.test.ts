// @vitest-environment jsdom
// A chart's background, text, grid and border colors on a theme switch: the ones left to the
// theme follow it, the ones someone chose stay, and the text stays readable on the background
// either way. Real charts (and a real workspace) on the native renderer, painting into the
// canvas stand-in.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { DARK_THEME, LIGHT_THEME, Vela } from '../src/index';
import { VelaWorkspace } from '../src/workspace/VelaWorkspace';
import { isDarkColor } from '../src/core/color';
import type { OHLCV } from '../src/core/model/ohlcv';
import type { ChartConfig } from '../src/renderers/native/core/chartConfig';
import { installCanvasStandIn } from './support/canvas-stand-in';

(globalThis as { CSS?: unknown }).CSS ??= { escape: (v: string) => v };
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

const bars: OHLCV[] = Array.from({ length: 50 }, (_, i) => ({ time: 1_700_000_000_000 + i * 60_000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 1 }));

let restoreCanvas: () => void;
beforeAll(() => {
    restoreCanvas = installCanvasStandIn();
    Element.prototype.animate ??= (() => ({ cancel() {}, finish() {}, addEventListener() {} })) as unknown as Element['animate'];
});
afterAll(() => restoreCanvas());

const disposers: Array<() => void> = [];
afterEach(() => {
    while (disposers.length) disposers.pop()!();
    document.body.replaceChildren();
});

function chart(options: ConstructorParameters<typeof Vela>[1] = {}): Vela {
    const host = document.createElement('div');
    document.body.append(host);
    const c = new Vela(host, { data: bars, live: false, ...options });
    disposers.push(() => c.destroy());
    return c;
}

const config = (c: Vela) => c.renderer.getConfig() as ChartConfig;
/** The surface colors a theme switch decides about, as getConfig() (and so the saved state) reports them. */
const surface = (c: Vela) => {
    const cfg = config(c);
    return {
        background: cfg.layout.background,
        textColor: cfg.layout.textColor,
        grid: cfg.grid.vertLines.color,
        gridHorz: cfg.grid.horzLines.color,
        border: cfg.priceScale.borderColor,
        separator: cfg.panes.separatorColor,
    };
};
const themeSurface = (t: typeof DARK_THEME) => ({
    background: t.background,
    textColor: t.textColor,
    grid: t.gridColor,
    gridHorz: t.gridColor,
    border: t.borderColor,
    separator: t.borderColor,
});
const readable = (c: Vela) => isDarkColor(config(c).layout.textColor) !== isDarkColor(config(c).layout.background);

describe('a background someone chose', () => {
    it('stays through light, dark and light again, and the candle color chosen with it stays too', () => {
        const c = chart();
        // The settings dialog's own call.
        c.renderer.applyConfig({ layout: { background: '#202040' }, candles: { upColor: '#ff00ff' } });
        for (const theme of ['light', 'dark', 'light', 'dark'] as const) {
            c.setTheme(theme);
            expect(config(c).layout.background, `after ${theme}`).toBe('#202040');
            expect(config(c).candles.upColor, `after ${theme}`).toBe('#ff00ff');
            expect(readable(c), `text readable after ${theme}`).toBe(true);
        }
    });

    it('keeps its text readable when the new theme would put dark text on it', () => {
        const c = chart();
        c.renderer.applyConfig({ layout: { background: '#202040' } });
        c.setTheme('light');
        // The theme's dark ink would vanish on a dark background: the inks come from the
        // built-in theme that matches the background instead.
        expect(surface(c)).toMatchObject({ background: '#202040', textColor: DARK_THEME.textColor, grid: DARK_THEME.gridColor, border: DARK_THEME.borderColor });
    });

    it('stays even when it is exactly the other theme’s default', () => {
        const c = chart();
        c.renderer.applyConfig({ layout: { background: LIGHT_THEME.background } });
        expect(readable(c)).toBe(true);
        c.setTheme('light');
        c.setTheme('dark');
        expect(config(c).layout.background).toBe(LIGHT_THEME.background);
        expect(readable(c)).toBe(true);
        c.setTheme('light');
        c.setTheme('dark');
        expect(config(c).layout.background).toBe(LIGHT_THEME.background);
    });

    it('can be handed back to the theme by choosing the theme’s own background', () => {
        const c = chart();
        c.renderer.applyConfig({ layout: { background: '#202040' } });
        c.renderer.applyConfig({ layout: { background: DARK_THEME.background } });
        c.setTheme('light');
        expect(surface(c)).toEqual(themeSurface(LIGHT_THEME));
    });
});

describe('text, grid and border colors someone chose', () => {
    it('stay through light, dark and light again', () => {
        const c = chart();
        c.renderer.applyConfig({
            layout: { background: '#202040', textColor: '#ffcc00' },
            grid: { vertLines: { color: '#334455' }, horzLines: { color: '#335544' } },
            priceScale: { borderColor: '#665544' },
            panes: { separatorColor: '#776655' },
        });
        for (const theme of ['light', 'dark', 'light'] as const) {
            c.setTheme(theme);
            expect(surface(c), `after ${theme}`).toEqual({
                background: '#202040',
                textColor: '#ffcc00',
                grid: '#334455',
                gridHorz: '#335544',
                border: '#665544',
                separator: '#776655',
            });
        }
    });

    it('keeps chosen grid and border colors even when another theme uses them as defaults', () => {
        const c = chart({ theme: 'dark' });
        c.renderer.applyConfig({
            grid: { vertLines: { color: LIGHT_THEME.gridColor } },
            priceScale: { borderColor: LIGHT_THEME.borderColor },
            panes: { separatorColor: LIGHT_THEME.borderColor },
        });
        c.setTheme('light');
        c.renderer.applyConfig({ layout: { fontSize: 13 } });
        c.setTheme('dark');
        expect(surface(c)).toMatchObject({
            grid: LIGHT_THEME.gridColor,
            gridHorz: DARK_THEME.gridColor,
            border: LIGHT_THEME.borderColor,
            separator: LIGHT_THEME.borderColor,
        });
    });

    it('stay on the theme’s background, the grid and border colors included', () => {
        const c = chart();
        c.renderer.applyConfig({ grid: { vertLines: { color: '#334455' }, horzLines: { color: '#335544' } }, priceScale: { borderColor: '#665544' }, panes: { separatorColor: '#776655' } });
        for (const theme of [LIGHT_THEME, DARK_THEME, LIGHT_THEME]) {
            c.setTheme(theme);
            expect(surface(c)).toEqual({ background: theme.background, textColor: theme.textColor, grid: '#334455', gridHorz: '#335544', border: '#665544', separator: '#776655' });
        }
    });

    it('give way to the theme’s text while a light text would sit on the light theme’s white, and come back on dark', () => {
        const c = chart();
        c.renderer.applyConfig({ layout: { textColor: '#ffcc00' } });
        expect(config(c).layout.textColor).toBe('#ffcc00');
        c.setTheme('light');
        expect(config(c).layout.textColor).toBe(LIGHT_THEME.textColor);
        c.setTheme('dark');
        expect(config(c).layout.textColor).toBe('#ffcc00');
    });
});

describe('colors left to the theme', () => {
    it('follow light, dark and light again', () => {
        const c = chart();
        for (const theme of [LIGHT_THEME, DARK_THEME, LIGHT_THEME]) {
            c.setTheme(theme);
            expect(surface(c)).toEqual(themeSurface(theme));
        }
    });

    it('still follow after the config went through a save and restore (every value written out)', () => {
        const c = chart();
        c.renderer.applyConfig(config(c));
        c.renderer.applyConfig({ candles: { upColor: '#ff00ff' } }); // an unrelated settings edit
        c.setTheme('light');
        expect(surface(c)).toEqual(themeSurface(LIGHT_THEME));
        expect(config(c).candles.upColor).toBe('#ff00ff');
        c.setTheme('dark');
        expect(surface(c)).toEqual(themeSurface(DARK_THEME));
    });

    it('follow next to a chosen background', () => {
        const c = chart();
        c.renderer.applyConfig({ layout: { background: '#fff8e0' } }); // a light background on the dark theme
        c.setTheme('light');
        expect(surface(c)).toEqual({ ...themeSurface(LIGHT_THEME), background: '#fff8e0' });
    });
});

describe('reset defaults in the chart settings', () => {
    it('gives the current theme’s colors after a switch, and they follow the next one', () => {
        const c = chart();
        c.renderer.applyConfig({ layout: { background: '#202040' } });
        c.setTheme('light');
        // The dialog's Reset defaults button runs exactly this.
        const native = (c.renderer as unknown as { renderer: { factoryConfig: ChartConfig; factoryResetDocument(f: ChartConfig): ChartConfig } }).renderer;
        c.renderer.applyConfig(native.factoryResetDocument(native.factoryConfig));
        expect(surface(c)).toEqual(themeSurface(LIGHT_THEME));
        c.setTheme('dark');
        expect(surface(c)).toEqual(themeSurface(DARK_THEME));
    });
});

describe('a saved chart with a chosen background', () => {
    it('restores exactly, then keeps the background through the next switch', () => {
        const a = chart();
        a.renderer.applyConfig({ layout: { background: '#202040' } });
        a.setTheme('light');
        const saved = JSON.parse(JSON.stringify(config(a))) as ChartConfig;
        expect(saved.layout.background).toBe('#202040');

        const b = chart({ theme: 'light' });
        b.renderer.applyConfig(saved);
        expect(config(b)).toEqual(saved);
        b.setTheme('dark');
        expect(config(b).layout.background).toBe('#202040');
        expect(readable(b)).toBe(true);
        b.setTheme('light');
        expect(config(b).layout.background).toBe('#202040');
    });

    it('restored under the other theme keeps the background it was saved with', () => {
        const a = chart();
        a.renderer.applyConfig({ layout: { background: '#202040' } });
        const saved = JSON.parse(JSON.stringify(config(a))) as ChartConfig;
        const b = chart({ theme: 'light' });
        b.renderer.applyConfig(saved);
        expect(config(b).layout.background).toBe('#202040');
        b.setTheme('dark');
        b.setTheme('light');
        expect(config(b).layout.background).toBe('#202040');
        expect(readable(b)).toBe(true);
    });
});

describe('a workspace', () => {
    function workspace(): VelaWorkspace {
        const host = document.createElement('div');
        document.body.append(host);
        const ws = new VelaWorkspace(host, { layout: '2h' } as never);
        disposers.push(() => ws.destroy());
        return ws;
    }

    it('keeps each cell’s chosen background through its light and dark toggle', () => {
        const ws = workspace();
        const [one, two] = ws.cells().map((c) => c.chart);
        one!.renderer.applyConfig({ layout: { background: '#202040' } });
        ws.setTheme('light');
        expect(config(one!).layout.background).toBe('#202040');
        expect(config(two!).layout.background).toBe(LIGHT_THEME.background);
        ws.setTheme('dark');
        expect(config(one!).layout.background).toBe('#202040');
        expect(config(two!).layout.background).toBe(DARK_THEME.background);
    });

    it('keeps a chosen background when the theme is picked in the chart settings', () => {
        const ws = workspace();
        const chartOne = ws.cells()[0]!.chart;
        chartOne.renderer.applyConfig({ layout: { background: '#202040' } });
        chartOne.renderer.openSettings('Canvas');
        // The dialog's Canvas → Theme row, as a pick in it reaches the chart.
        const native = (chartOne.renderer as unknown as { renderer: { settingsDialog: { themeControl: { onSelect(id: string): void } } } }).renderer;
        const dialog = native.settingsDialog;
        dialog.themeControl.onSelect('light');
        expect(ws.cells().map((c) => config(c.chart).layout.background)).toEqual(['#202040', LIGHT_THEME.background]);
        dialog.themeControl.onSelect('dark');
        expect(ws.cells().map((c) => config(c.chart).layout.background)).toEqual(['#202040', DARK_THEME.background]);
    });
});
