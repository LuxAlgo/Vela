// @vitest-environment jsdom
import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { Vela } from '../src/Vela';
import { installCanvasStandIn, painted } from './support/canvas-stand-in';
import { ASK_COLOR, BID_COLOR, ChromeRenderer } from '../src/renderers/native/chrome/ChromeRenderer';
import { SceneGraph } from '../src/renderers/native/core/SceneGraph';
import { CoordinateSystem } from '../src/renderers/native/core/CoordinateSystem';
import { NativeRenderer } from '../src/renderers/native/NativeRenderer';
import { DARK_THEME } from '../src/core/theme';
import { priceAxisItems, type PriceAxisState } from '../src/widget/context-menu-model';

// ── bid and ask labels on the price scale, and bid and ask lines across the price pane ──

const W = 800;
const H = 400;
const DATA_W = 736; // 800 minus the 64px master scale column
const BARS = 20;
const T0 = Date.UTC(2026, 0, 5);
const DAY = 86_400_000;

interface Chip { x: number; y: number; w: number; h: number; color: string }
interface Text { text: string; x: number; y: number }
interface Line { y: number; color: string; fromX: number; toX: number }

/** A recording 2d-context stand-in: filled rects, texts and stroked horizontal lines. */
function fakeCanvas() {
    const chips: Chip[] = [];
    const texts: Text[] = [];
    const lines: Line[] = [];
    let path: Array<[number, number]> = [];
    const ctx = {
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        font: '',
        textBaseline: '',
        textAlign: '',
        globalAlpha: 1,
        setTransform() {},
        clearRect() {},
        save() {},
        restore() {},
        beginPath() {
            path = [];
        },
        moveTo(x: number, y: number) {
            path.push([x, y]);
        },
        lineTo(x: number, y: number) {
            path.push([x, y]);
        },
        stroke() {
            const [a, b] = path;
            if (a && b && a[1] === b[1]) lines.push({ y: a[1], color: String(this.strokeStyle).toUpperCase(), fromX: a[0], toX: b[0] });
        },
        strokeRect() {},
        setLineDash() {},
        fill() {},
        rect() {},
        clip() {},
        arc() {},
        quadraticCurveTo() {},
        closePath() {},
        drawImage() {},
        measureText: (t: string) => ({ width: t.length * 7 }),
        fillRect(x: number, y: number, w: number, h: number) {
            chips.push({ x, y, w, h, color: String(this.fillStyle).toUpperCase() });
        },
        fillText(text: string, x: number, y: number) {
            texts.push({ text, x, y });
        },
    };
    return { canvas: { width: W, height: H, getContext: () => ctx } as unknown as HTMLCanvasElement, chips, texts, lines };
}

/** A price pane spanning 0–300 over prices 90–110 (one point is 15px), candles closing at 100 (y = 150). */
function setup(opts: { invert?: boolean } = {}) {
    const s = new SceneGraph();
    const price = s.ensurePane('price', 'price', 0, 3);
    price.bounds = { top: 0, height: 300 };
    price.scale = { min: 90, max: 110, ...(opts.invert ? { invert: true } : {}) };
    s.bars = Array.from({ length: BARS }, (_, i) => ({ time: T0 + i * DAY, open: 100, high: 101, low: 99, close: 100, volume: 1 }));
    s.showCountdown = false;
    s.showPriceLabel = true;
    s.showBidAskLabels = true;
    const coords = new CoordinateSystem();
    coords.setSize(DATA_W, H, 1);
    coords.setBars(s.bars.map((b) => b.time));
    const { canvas, chips, texts, lines } = fakeCanvas();
    const chrome = new ChromeRenderer();
    chrome.mount(canvas);
    const render = () => {
        chips.length = 0;
        texts.length = 0;
        lines.length = 0;
        chrome.render(s, coords, DARK_THEME);
    };
    return { scene: s, render, chips, texts, lines, coords };
}

const axisChips = (chips: Chip[]): Chip[] => chips.filter((c) => c.x > DATA_W && c.h === 16);
const chipOf = (chips: Chip[], color: string): Chip | undefined => axisChips(chips).find((c) => c.color === color.toUpperCase());
const textOn = (texts: Text[], chip: Chip): string | undefined => texts.find((t) => t.x > chip.x && t.x < chip.x + chip.w && Math.abs(t.y - (chip.y + chip.h / 2)) < 0.5)?.text;
const overlaps = (a: Chip, b: Chip): boolean => a.y < b.y + b.h - 1e-6 && b.y < a.y + a.h - 1e-6;
/** The last-price chip: the candle's own color, at the close. */
const lastChip = (chips: Chip[]): Chip | undefined => axisChips(chips).find((c) => c.color !== ASK_COLOR.toUpperCase() && c.color !== BID_COLOR.toUpperCase() && Math.abs(c.y + 8 - 150) < 0.5);

const state = (over: Partial<PriceAxisState> = {}): PriceAxisState => ({
    auto: true,
    invert: false,
    choice: 'regular',
    axisLabels: true,
    priceLabel: true,
    countdown: false,
    indicatorValueLabels: true,
    indicatorNameLabels: false,
    bidAskLabels: false,
    bidAskLines: false,
    priceLine: true,
    ...over,
});

describe('bid and ask labels on the price scale', () => {
    it('shows the ask in red and the bid in blue, each centered on its own price', () => {
        const { scene, render, chips, texts } = setup();
        scene.quote = { bid: 96, ask: 104 };
        render();
        const ask = chipOf(chips, ASK_COLOR);
        const bid = chipOf(chips, BID_COLOR);
        expect(ask!.y + 8).toBeCloseTo(90); // 104 on a 90–110 scale over 300px
        expect(bid!.y + 8).toBeCloseTo(210);
        expect(textOn(texts, ask!)).toMatch(/^104(\.0+)?$/);
        expect(textOn(texts, bid!)).toMatch(/^96(\.0+)?$/);
    });

    it('keeps the last price in place and puts the ask above it and the bid below it when they are a tick apart', () => {
        const { scene, render, chips } = setup();
        scene.quote = { bid: 99.99, ask: 100.01 };
        render();
        const last = lastChip(chips)!;
        const ask = chipOf(chips, ASK_COLOR)!;
        const bid = chipOf(chips, BID_COLOR)!;
        expect(last.y).toBeCloseTo(142);
        expect(overlaps(ask, last) || overlaps(bid, last) || overlaps(ask, bid)).toBe(false);
        expect(ask.y).toBeLessThan(last.y);
        expect(bid.y).toBeGreaterThan(last.y);
    });

    it('still puts the ask above and the bid below when either one equals the last price', () => {
        for (const quote of [{ bid: 100, ask: 100.25 }, { bid: 99.75, ask: 100 }, { bid: 100, ask: 100 }]) {
            const { scene, render, chips } = setup();
            scene.quote = quote;
            render();
            const last = lastChip(chips)!;
            expect(chipOf(chips, ASK_COLOR)!.y).toBeLessThan(last.y);
            expect(chipOf(chips, BID_COLOR)!.y).toBeGreaterThan(last.y);
        }
    });

    it.each([false, true])('orders equal quotes around the last price on a log scale (inverted %s)', (invert) => {
        const { scene, render, chips } = setup({ invert });
        scene.panes.get('price')!.scale.log = true;
        scene.quote = { bid: 100, ask: 100 };
        render();
        const ask = chipOf(chips, ASK_COLOR)!;
        const bid = chipOf(chips, BID_COLOR)!;
        const last = axisChips(chips).find((c) => c !== ask && c !== bid)!;
        expect((invert ? bid : ask).y).toBeLessThan(last.y);
        expect((invert ? ask : bid).y).toBeGreaterThan(last.y);
    });

    it('follows an inverted scale, where higher prices sit lower: the ask goes below the last price', () => {
        const { scene, render, chips } = setup({ invert: true });
        scene.quote = { bid: 99.99, ask: 100.01 };
        render();
        const last = lastChip(chips)!;
        expect(chipOf(chips, ASK_COLOR)!.y).toBeGreaterThan(last.y);
        expect(chipOf(chips, BID_COLOR)!.y).toBeLessThan(last.y);
    });

    it('is off until turned on, and shows nothing without a live bid and ask', () => {
        expect(new SceneGraph().showBidAskLabels).toBe(false);
        const { scene, render, chips } = setup();
        render();
        expect(chipOf(chips, ASK_COLOR) ?? chipOf(chips, BID_COLOR)).toBeUndefined();
        scene.quote = { bid: 96, ask: 104 };
        scene.showBidAskLabels = false;
        render();
        expect(chipOf(chips, ASK_COLOR) ?? chipOf(chips, BID_COLOR)).toBeUndefined();
    });

    it('shows the one side a feed has when the other is missing', () => {
        const { scene, render, chips } = setup();
        scene.quote = { bid: 96, ask: null };
        render();
        expect(chipOf(chips, BID_COLOR)).toBeDefined();
        expect(chipOf(chips, ASK_COLOR)).toBeUndefined();
    });

    it('leaves off a side whose price is out of view, and both when the price series is hidden', () => {
        const { scene, render, chips } = setup();
        scene.quote = { bid: 96, ask: 130 };
        render();
        expect(chipOf(chips, ASK_COLOR)).toBeUndefined();
        expect(chipOf(chips, BID_COLOR)).toBeDefined();
        scene.candlesHidden = true;
        render();
        expect(chipOf(chips, BID_COLOR)).toBeUndefined();
    });

    it.each([104, 100])('moves indicator labels away from the bid and ask at %i', (value) => {
        const { scene, render, chips } = setup();
        scene.indicators.set('ma', {
            id: 'ma',
            title: 'MA',
            shorttitle: 'MA',
            overlay: true,
            paneHint: 'price',
            paneId: 'price',
            series: [{ id: 'MA', title: 'MA', kind: 'line', paneId: 'price', points: scene.bars.map((b) => ({ time: b.time, value })), style: { color: '#f0a030', width: 1, lineStyle: 'solid' } }],
            fills: [],
            backgrounds: [],
            priceLines: [],
            inputs: [],
            inputValues: {},
        } as never);
        scene.quote = { bid: 200 - value, ask: value };
        render();
        const ask = chipOf(chips, ASK_COLOR)!;
        const ma = axisChips(chips).find((c) => c.color.toLowerCase() === '#f0a030' || c.color.startsWith('RGB'))!;
        expect(overlaps(ma, chipOf(chips, BID_COLOR)!)).toBe(false);
        expect(overlaps(ma, lastChip(chips)!)).toBe(false);
        expect(overlaps(ma, ask)).toBe(false);
    });
});

describe('bid and ask lines across the price pane', () => {
    it('draws a red ask line and a blue bid line across the whole plot, at their own prices', () => {
        const { scene, render, lines } = setup();
        scene.showBidAskLabels = false;
        scene.showBidAskLines = true;
        scene.quote = { bid: 99.99, ask: 100.01 };
        render();
        const ask = lines.find((l) => l.color === ASK_COLOR.toUpperCase())!;
        const bid = lines.find((l) => l.color === BID_COLOR.toUpperCase())!;
        expect(ask.y).toBeCloseTo(Math.round(149.85) + 0.5);
        expect(bid.y).toBeCloseTo(Math.round(150.15) + 0.5);
        expect([ask.fromX, ask.toX]).toEqual([0, DATA_W]);
    });

    it('is off until turned on, independent of the labels', () => {
        expect(new SceneGraph().showBidAskLines).toBe(false);
        const { scene, render, lines } = setup();
        scene.quote = { bid: 96, ask: 104 };
        render();
        expect(lines.some((l) => l.color === ASK_COLOR.toUpperCase() || l.color === BID_COLOR.toUpperCase())).toBe(false);
    });
});

describe('bid and ask switches in the price scale menu', () => {
    it('offers "Bid and ask labels" under Labels and "Bid and ask lines" under Levels, showing whether each is on', () => {
        const items = priceAxisItems(state({ bidAskLabels: true }));
        const labels = items.find((i) => i.id === 'labels')!.submenu!;
        const levels = items.find((i) => i.id === 'levels')!.submenu!;
        expect(labels.find((i) => i.id === 'toggle:bidAskLabels')).toMatchObject({ label: 'Bid and ask labels', checked: true });
        expect(levels.find((i) => i.id === 'toggle:bidAskLines')).toMatchObject({ label: 'Bid and ask lines', checked: false });
    });

    it('tells the host when either is turned on or off, so it can start or stop its live feed', () => {
        const r = new NativeRenderer();
        let told = 0;
        r.onConfigChanged(() => (told += 1));
        r.applyFeature('bidAskLabels', true);
        r.applyFeature('bidAskLines', true);
        r.applyFeature('bidAskLabels', true); // no change
        r.applyFeature('bidAskLabels', false);
        expect(told).toBe(3);
    });

    it('keeps both choices in the saved chart settings', () => {
        const r = new NativeRenderer();
        r.applyFeature('bidAskLabels', true);
        r.applyFeature('bidAskLines', true);
        const saved = r.getConfig();
        expect(saved.priceScale).toMatchObject({ bidAskLabels: true, bidAskLines: true });
        const restored = new NativeRenderer();
        restored.applyConfig(saved);
        expect(restored.readFeature('bidAskLabels')).toBe(true);
        expect(restored.readFeature('bidAskLines')).toBe(true);
    });
});

describe('the live bid and ask a host hands the chart', () => {
    it('keeps only finite prices, and nothing when neither side has one', () => {
        const r = new NativeRenderer();
        r.applyFeature('quote', { bid: 101.5, ask: Number.NaN });
        expect(r.readFeature('quote')).toEqual({ bid: 101.5, ask: null });
        r.applyFeature('quote', { bid: 'x', ask: Infinity });
        expect(r.readFeature('quote')).toBeNull();
        r.applyFeature('quote', { bid: 1, ask: 2 });
        r.applyFeature('quote', null);
        expect(r.readFeature('quote')).toBeNull();
    });

    it('forgets the last market’s bid and ask when the chart switches to another symbol', () => {
        const r = new NativeRenderer();
        r.setSymbolName('NQ1!');
        r.applyFeature('quote', { bid: 21000, ask: 21000.25 });
        r.setSymbolName('ES1!');
        expect(r.readFeature('quote')).toBeNull();
    });
});

describe('market quotes on a mounted chart', () => {
    let chart: Vela;
    let restoreCanvas: () => void;
    const data = setup().scene.bars;
    const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));

    beforeEach(async () => {
        (globalThis as { CSS?: unknown }).CSS ??= { escape: (v: string) => v };
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
            observe() {}
            unobserve() {}
            disconnect() {}
        };
        restoreCanvas = installCanvasStandIn();
        const host = document.createElement('div');
        document.body.append(host);
        chart = new Vela(host, { symbol: 'AAA:BTCUSDT', data, live: false, volume: false });
        await chart.ready();
    });
    afterEach(() => {
        chart.destroy();
        restoreCanvas();
        document.body.replaceChildren();
        painted.length = 0;
    });

    it('clears the previous quote when the exchange changes but the ticker stays the same', async () => {
        chart.renderer.set('quote', { bid: 99, ask: 101 });
        await chart.setMarket({ symbol: 'BBB:BTCUSDT', data });
        expect(chart.renderer.get('quote')).toBeNull();
    });

    it('moves a drawing chip away from a live ask, then returns it when the quote clears', async () => {
        chart.renderer.set('bidAskLabels', true);
        chart.drawings.add('hline', { anchors: [{ time: T0, price: 100.71 }] });
        await frame();
        const positions = () => [...new Map(painted.filter((p) => p.text === '100.71').map((p) => [p.canvas, p.y])).values()];
        const [initial] = positions();
        expect(initial).toBeDefined();
        painted.length = 0;
        chart.renderer.set('quote', { ask: 100.71 });
        await frame();
        const chips = positions();
        expect(chips).toHaveLength(2);
        expect(Math.abs(chips[0]! - chips[1]!)).toBeGreaterThanOrEqual(15);
        painted.length = 0;
        chart.renderer.set('quote', null);
        await frame();
        expect(positions()).toEqual([initial]);
    });
});
