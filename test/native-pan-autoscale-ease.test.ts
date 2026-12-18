import { describe, it, expect } from 'vitest';
import { NativeRenderer } from '../src/renderers/native/NativeRenderer';
import { mergeConfig } from '../src/renderers/native/core/chartConfig';
import {
    resolveAnimations,
    type AnimationConfig,
} from '../src/core/options';

/* eslint-disable @typescript-eslint/no-explicit-any -- the animation state is private by design; the tests read it */
function makeRenderer(animations?: boolean | AnimationConfig) {
    const r = new NativeRenderer({
        currentPriceLine: true, logScale: false, nativeBackend: 'canvas2d', ...resolveAnimations(animations),
        glow: 0, upColor: '#0f0', downColor: '#f00', priceStyle: 'candles',
    });
    const anyR = r as any;
    anyR.coords.setSize(800, 200, 1);
    anyR.coords.setBars(Array.from({ length: 100 }, (_, i) => (i + 1) * 1000));
    anyR.coords.setViewport({ barSpacing: 10, rightOffset: 20 });
    let starts = 0;
    let invalidates = 0;
    anyR.scheduler = { invalidate: () => { invalidates += 1; } };
    anyR.animator = { active: false, start: () => { starts += 1; }, stop: () => {} };
    anyR.emitViewportChange = () => {};
    anyR.introPlayed = true;
    return { r, anyR, starts: () => starts, invalidates: () => invalidates };
}

describe('pan autoscale easing', () => {
    it('user pan with animAutoscale.on eases vertical autoscale', () => {
        const { anyR, starts } = makeRenderer({ autoscale: true });
        // Seed an initial scale so the next compute has a previous range to ease from.
        anyR.scene.ensurePane('price', 'price', 0);
        const pane = anyR.scene.panes.get('price')!;
        pane.scale = { min: 0, max: 100 };
        pane.scaleTarget = { min: 0, max: 100 };
        pane.initialized = true;
        // Move the viewport horizontally (user pan) — applyViewport is called with easeScale=true.
        anyR.applyViewport({ barSpacing: 10, rightOffset: 30 }, true);
        // Now change the target so computeScales sees a delta worth easing from.
        pane.scaleTarget = { min: 0, max: 200 };
        anyR.computeScales();
        expect(starts()).toBeGreaterThan(0);
        expect(pane.scaleTarget).not.toBeNull();
    });

    it('user pan with animAutoscale.off snaps immediately', () => {
        const { anyR, starts } = makeRenderer({ autoscale: false });
        anyR.scene.ensurePane('price', 'price', 0);
        const pane = anyR.scene.panes.get('price')!;
        pane.scale = { min: 0, max: 100 };
        pane.scaleTarget = { min: 0, max: 100 };
        pane.initialized = true;
        anyR.applyViewport({ barSpacing: 10, rightOffset: 30 }, true);
        pane.scaleTarget = { min: 0, max: 200 };
        anyR.computeScales();
        expect(starts()).toBe(0);
        // Snapped: the visible scale already matches the computed target, no easing pending.
        expect(pane.scale).toEqual(pane.scaleTarget);
    });

    it('programmatic applyViewport snaps immediately', () => {
        const { anyR, starts } = makeRenderer({ autoscale: true });
        anyR.scene.ensurePane('price', 'price', 0);
        const pane = anyR.scene.panes.get('price')!;
        pane.scale = { min: 0, max: 100 };
        pane.scaleTarget = { min: 0, max: 100 };
        pane.initialized = true;
        anyR.applyViewport({ barSpacing: 10, rightOffset: 30 }); // easeScale defaults to false
        pane.scaleTarget = { min: 0, max: 200 };
        anyR.computeScales();
        expect(starts()).toBe(0);
        // Snapped: the visible scale already matches the computed target, no easing pending.
        expect(pane.scale).toEqual(pane.scaleTarget);
    });

    it('setBars without preserveView snaps scales immediately', () => {
        const { anyR, starts } = makeRenderer({ autoscale: true });
        anyR.scene.ensurePane('price', 'price', 0);
        const pane = anyR.scene.panes.get('price')!;
        pane.scale = { min: 0, max: 100 };
        pane.scaleTarget = { min: 0, max: 100 };
        pane.initialized = true;
        anyR.setBars(
            Array.from({ length: 100 }, (_, i) => ({
                time: (i + 1) * 1000,
                open: i,
                high: i + 10,
                low: i - 1,
                close: i + 5,
                volume: 1,
            })),
        );
        expect(anyR.snapScalesOnce).toBe(true);
        expect(anyR.easeAutoscaleOnce).toBe(false);
        anyR.computeScales();
        expect(starts()).toBe(0);
        // Snapped: the visible scale already matches the computed target, no easing pending.
        expect(pane.scale).toEqual(pane.scaleTarget);
    });
});
