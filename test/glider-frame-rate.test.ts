// The keyboard zoom Glider (src/widget/glide.ts) must run its FOLLOW easing at the
// same wall-clock speed regardless of display refresh rate. dtMs is clamped to
// [1, 64] and converted into an equivalent alpha for each frame.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Glider } from '../src/widget/glide';
import type { Vela } from '../src/Vela';

// ── manual rAF pump with explicit timestamps (node has no requestAnimationFrame) ──
let frameQueue: Array<{ cb: FrameRequestCallback; id: number }> = [];
let nextFrameId = 1;
let nowMs = 0;
const realRaf = globalThis.requestAnimationFrame;
const realCaf = globalThis.cancelAnimationFrame;

/** Fires all queued callbacks at the current `nowMs` without advancing time. */
function fireFrame(): void {
    const cbs = frameQueue;
    frameQueue = [];
    for (const { cb } of cbs) cb(nowMs);
}

/** Fires `frames` frames, advancing the clock by `frameMs` before each one. */
function pump(frames: number, frameMs: number): void {
    for (let i = 0; i < frames && frameQueue.length > 0; i++) {
        nowMs += frameMs;
        fireFrame();
    }
}

beforeEach(() => {
    frameQueue = [];
    nextFrameId = 1;
    // Start at a realistic performance.now() value (> 0) so the very first
    // frame's timestamp is non-zero and Glider.tick()'s `lastFrameMs > 0`
    // guard behaves as it does in a real browser.
    nowMs = 1000;
    globalThis.requestAnimationFrame = (cb: FrameRequestCallback): number => {
        const id = nextFrameId++;
        frameQueue.push({ cb, id });
        return id;
    };
    globalThis.cancelAnimationFrame = (id: number): void => {
        frameQueue = frameQueue.filter((f) => f.id !== id);
    };
});

afterEach(() => {
    globalThis.requestAnimationFrame = realRaf;
    globalThis.cancelAnimationFrame = realCaf;
});

/** A chart that records every applied range and reports it back unchanged. */
function recordingChart(from: number, to: number) {
    const applied: Array<{ from: number; to: number }> = [];
    const state = { from, to };
    const chart = {
        getVisibleRange: () => ({ ...state }),
        setVisibleRange: (r: { from: number; to: number }) => {
            state.from = r.from;
            state.to = r.to;
            applied.push({ ...r });
        },
    } as unknown as Vela;
    return { chart, applied };
}

const HOUR = 3_600_000;

describe('Glider frame-rate independence', () => {
    it('60Hz and 144Hz produce closely matching ranges after the same wall-clock time', () => {
        // Frame 1 always uses dt = 16.667ms (lastFrameMs === 0), regardless of
        // refresh rate — so fire one warmup frame at t = 1000, then compare equal
        // simulated wall-clock time afterwards: 100ms at 60Hz (6 × 100/6 ms) vs
        // 100ms at 144Hz (14 × 100/14 ms).
        const run = (frameMs: number, frameCount: number) => {
            const { chart, applied } = recordingChart(100 * HOUR, 200 * HOUR);
            const glider = new Glider(() => chart);
            glider.zoom(0.5);
            fireFrame(); // warmup frame at t = 1000: dt fixed at 16.667ms
            pump(frameCount, frameMs);
            expect(applied.length).toBe(frameCount + 1);
            return applied[applied.length - 1]!;
        };

        const at60Hz = run(100 / 6, 6); // 6 frames × 100/6 ms = 100ms
        const at144Hz = run(100 / 14, 14); // 14 frames × 100/14 ms = 100ms

        const span = at60Hz.to - at60Hz.from;
        const tol = span * 0.005; // within 0.5% of the visible span
        expect(Math.abs(at60Hz.from - at144Hz.from)).toBeLessThan(tol);
        expect(Math.abs(at60Hz.to - at144Hz.to)).toBeLessThan(tol);
        expect(Math.abs((at60Hz.to - at60Hz.from) - (at144Hz.to - at144Hz.from))).toBeLessThan(tol);
    });

    it('a 500ms frame gap clamps to 64ms and does not snap immediately to target', () => {
        const { chart, applied } = recordingChart(100 * HOUR, 200 * HOUR);
        const glider = new Glider(() => chart);
        glider.zoom(0.5);

        // First frame seeds lastFrameMs; subsequent frames use real dt.
        fireFrame();

        // Simulate a huge gap as if the tab was throttled: must clamp to 64ms.
        pump(1, 500);
        const afterGap = applied[applied.length - 1]!;

        // A 64ms step should not have reached the target yet.
        expect(afterGap.to).toBe(200 * HOUR);
        expect(afterGap.to - afterGap.from).toBeGreaterThan(50 * HOUR + 1);

        // Compare against an explicit 64ms gap: identical result.
        const { chart: chart2, applied: applied2 } = recordingChart(100 * HOUR, 200 * HOUR);
        const glider2 = new Glider(() => chart2);
        glider2.zoom(0.5);
        fireFrame();
        pump(1, 64);
        const after64 = applied2[applied2.length - 1]!;

        expect(afterGap.from).toBeCloseTo(after64.from, -6);
        expect(afterGap.to).toBeCloseTo(after64.to, -6);
        expect(afterGap.to - afterGap.from).toBeCloseTo(after64.to - after64.from, -6);
    });
});
