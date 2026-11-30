// @vitest-environment jsdom
// What the price scale paints on a device whose clock runs fast: no countdown once the
// device believes the candle closed, and the time really left once the server has answered.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ChromeRenderer } from '../src/renderers/native/chrome/ChromeRenderer';
import { SceneGraph } from '../src/renderers/native/core/SceneGraph';
import { CoordinateSystem } from '../src/renderers/native/core/CoordinateSystem';
import { DARK_THEME } from '../src/core/theme';
import { clockCorrection } from '../src/core/util/wall-clock';

const MIN = 60_000;
const OPEN = Date.UTC(2026, 10, 26, 12, 31, 0); // the forming 12:31 candle
const COUNTDOWN = /^\d\d:\d\d$/;

const DATA_W = 736; // the price scale starts here

/** A 2d-context stand-in that records every text painted on the price scale. */
function recordingCanvas() {
    const texts: string[] = [];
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
        beginPath() {},
        moveTo() {},
        lineTo() {},
        stroke() {},
        strokeRect() {},
        setLineDash() {},
        fill() {},
        rect() {},
        clip() {},
        arc() {},
        closePath() {},
        drawImage() {},
        fillRect() {},
        measureText: (t: string) => ({ width: t.length * 7 }),
        fillText(text: string, x: number) {
            if (x > DATA_W) texts.push(text);
        },
    };
    return { canvas: { width: 800, height: 400, getContext: () => ctx } as unknown as HTMLCanvasElement, texts };
}

/** A 1-minute chart whose forming candle opened at `OPEN`, with the countdown on. */
function chart() {
    const scene = new SceneGraph();
    const price = scene.ensurePane('price', 'price', 0, 3);
    price.bounds = { top: 0, height: 300 };
    price.scale = { min: 90, max: 110 };
    scene.bars = Array.from({ length: 20 }, (_, i) => ({ time: OPEN - (19 - i) * MIN, open: 100, high: 101, low: 99, close: 100, volume: 1 }));
    scene.showCountdown = true;
    scene.showPriceLabel = false;
    const coords = new CoordinateSystem();
    coords.setSize(DATA_W, 400, 1);
    coords.setBars(scene.bars.map((b) => b.time));
    const { canvas, texts } = recordingCanvas();
    const chrome = new ChromeRenderer();
    chrome.mount(canvas);
    return {
        /** Paint a frame; the countdowns it painted. */
        paint(): string[] {
            texts.length = 0;
            chrome.render(scene, coords, DARK_THEME);
            return texts.filter((t) => COUNTDOWN.test(t));
        },
    };
}

afterEach(async () => {
    vi.useRealTimers();
    await clockCorrection.setServerTimeSource(null);
    clockCorrection.reset();
});

describe('the countdown painted on a device whose clock runs 22 s fast', () => {
    it('is missing for the last 22 s of the candle, and reads the time left once the server answers', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const market = OPEN + 38_000; // 12:31:38 on the market's clock
        vi.setSystemTime(market + 22_000); // the device already reads 12:32:00
        const c = chart();
        expect(c.paint()).toEqual([]);
        await clockCorrection.setServerTimeSource(async () => market);
        expect(c.paint()).toEqual(['00:22']);
    });

    it('is painted to the last second of the candle', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const market = OPEN + 59_000;
        vi.setSystemTime(market + 22_000);
        await clockCorrection.setServerTimeSource(async () => market);
        expect(chart().paint()).toEqual(['00:01']);
    });
});
