import { describe, expect, it } from 'vitest';
import { createDrawing, type DrawingStyle, type DrawingTypeKey, type Projector } from '../src/core/drawings';
import { DARK_THEME } from '../src/core/theme';
import { DrawingPainter } from '../src/renderers/native/drawings/DrawingPainter';

type Point = [number, number];
const proj: Projector = {
    xOf: (t) => t,
    yOf: (p) => p,
    pxToPoint: (time, price) => ({ time, price }),
    paneIdAtY: () => 'price',
    width: 200,
    height: 100,
};

/** Only fills in the stroke color count, so badges, labels and curve fills stay out. */
function paint(type: DrawingTypeKey, points: Point[], style: Partial<DrawingStyle> = {}) {
    const color = '#ff004480';
    const d = createDrawing(type, {
        paneId: 'price',
        anchors: points.map(([time, price]) => ({ time, price })),
        style: { lineColor: color, lineWidth: 2, lineStyle: 'dashed', ...style },
    })!;
    const circles: Array<{ center: Point; radius: number }> = [];
    const arrows: Array<{ tip: Point; base: Point }> = [];
    const shafts: Point[][] = [];
    let path: Point[] = [];
    let circle: (typeof circles)[number] | undefined;
    const ctx = {
        fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1,
        save() {}, restore() {}, setLineDash() {}, closePath() {}, arcTo() {},
        stroke() {
            if (ctx.strokeStyle === color && ctx.lineWidth === d.style.lineWidth) shafts.push(path);
        },
        fillText() {}, strokeText() {}, measureText: () => ({ width: 0 }),
        beginPath() { path = []; circle = undefined; },
        moveTo(x: number, y: number) { path.push([x, y]); },
        lineTo(x: number, y: number) { path.push([x, y]); },
        arc(x: number, y: number, radius: number) { circle = { center: [x, y], radius }; },
        fill() {
            if (ctx.fillStyle !== color) return;
            if (circle) circles.push(circle);
            const [tip, a, b] = path;
            if (tip && a && b) arrows.push({ tip, base: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] });
        },
    };
    new DrawingPainter().paintAll(ctx as unknown as CanvasRenderingContext2D, [d], proj, DARK_THEME);
    return { circles, arrows, shafts };
}

describe('drawing endpoint markers', () => {
    const line: Point[] = [[150, 40], [20, 40]];

    it.each(['trendline', 'arrow', 'infoline', 'trendangle', 'polyline', 'path'] as const)('ends the %s shaft inside both heads, away from their tips', (type) => {
        const { shafts, arrows } = paint(type, line, { lineWidth: 6, startMarker: 'arrow', endMarker: 'arrow' });
        expect(arrows.map((a) => a.tip)).toEqual(line);
        expect(shafts[0]![0]![0]).toBeGreaterThanOrEqual(arrows[0]!.base[0]);
        expect(shafts[0]![0]![0]).toBeLessThan(140);
        expect(shafts[0]![1]![0]).toBeLessThanOrEqual(arrows[1]!.base[0]);
        expect(shafts[0]![1]![0]).toBeGreaterThan(30);
    });

    it('trims both ends across multiple curve samples without moving the tips', () => {
        const { shafts, arrows } = paint('curve', [[10, 10], [110, 10], [60, 60]], { lineWidth: 6, lineStyle: 'solid', startMarker: 'arrow', endMarker: 'arrow' });
        expect(arrows.map((a) => a.tip)).toEqual([[10, 10], [110, 10]]);
        expect(shafts).toHaveLength(1);
        expect(shafts[0]!.length).toBeGreaterThan(2);
        for (const [x, y] of shafts.flat()) {
            expect(Math.hypot(x - 10, y - 10)).toBeGreaterThan(12);
            expect(Math.hypot(x - 110, y - 10)).toBeGreaterThan(12);
        }
    });

    it('keeps the head connected when a brush turns just before its tip', () => {
        const { shafts, arrows } = paint('freehand', [[10, 40], [150, 40], [150, 42]], { lineStyle: 'solid', lineWidth: 6, endMarker: 'arrow' });
        const shaft = shafts[0]!;
        const [x, y] = shaft[shaft.length - 1]!;
        const { tip, base } = arrows[0]!;
        expect(tip).toEqual([150, 42]);
        expect(Math.hypot(base[0] - x, base[1] - y)).toBeLessThan(3);
    });

    it('preserves the extended end of a reversed trend line and trims its finite arrow', () => {
        const { shafts } = paint('trendline', line, { extendRight: true, endMarker: 'arrow' });
        expect(shafts[0]![0]![0]).toBeGreaterThan(25);
        expect(shafts[0]![1]![0]).toBeGreaterThan(proj.width);
    });

    it('leaves the full shaft for circles and bare endpoints', () => {
        expect(paint('trendline', line, { startMarker: 'circle', endMarker: 'none' }).shafts).toEqual([line]);
    });

    it.each(['trendline', 'arrow', 'infoline', 'trendangle'] as const)('uses the original anchor order for %s', (type) => {
        const { circles, arrows } = paint(type, line, { startMarker: 'circle', endMarker: 'arrow', extendLeft: true, extendRight: true });
        expect(circles).toEqual([{ center: line[0], radius: expect.any(Number) }]);
        expect(arrows).toHaveLength(1);
        expect(arrows[0]!.tip).toEqual(line[1]);
        expect(arrows[0]!.base[0]).toBeGreaterThan(20);
    });

    it.each(['polyline', 'path', 'freehand'] as const)('uses only the outer nonzero segments of a %s', (type) => {
        const points: Point[] = [[10, 10], [10, 10], [60, 10], [60, 90], [60, 90]];
        const { arrows } = paint(type, points, { startMarker: 'arrow', endMarker: 'arrow' });
        expect(arrows).toHaveLength(2);
        const start = arrows.find((a) => a.tip[0] === 10)!;
        const end = arrows.find((a) => a.tip[1] === 90)!;
        expect(start.tip).toEqual([10, 10]);
        expect(start.base[0]).toBeGreaterThan(10);
        expect(start.base[1]).toBeCloseTo(10);
        expect(end.tip).toEqual([60, 90]);
        expect(end.base[0]).toBeCloseTo(60);
        expect(end.base[1]).toBeLessThan(90);
    });

    it('aligns both curve arrows with the exact quadratic tangents', () => {
        const { arrows } = paint('curve', [[10, 10], [180, 90], [10, 90]], { startMarker: 'arrow', endMarker: 'arrow', fillColor: '#222' });
        expect(arrows).toHaveLength(2);
        const start = arrows.find((a) => a.tip[0] === 10)!;
        const end = arrows.find((a) => a.tip[0] === 180)!;
        expect(start.tip).toEqual([10, 10]);
        expect(start.base[0]).toBeCloseTo(10, 8);
        expect(start.base[1]).toBeGreaterThan(10);
        expect(end.tip).toEqual([180, 90]);
        expect(end.base[0]).toBeLessThan(180);
        expect(end.base[1]).toBeCloseTo(90, 8);
    });

    it('uses the chord when a curve control coincides with its end or is still missing', () => {
        for (const points of [line, [...line, line[1]!]]) {
            const { arrows } = paint('curve', points, { endMarker: 'arrow' });
            expect(arrows[0]!.tip).toEqual(line[1]);
            expect(arrows[0]!.base[0]).toBeGreaterThan(20);
            expect(arrows[0]!.base[1]).toBeCloseTo(40);
        }
    });

    it.each(['ray', 'hray'] as const)('only marks the finite start of a %s', (type) => {
        const { circles, arrows, shafts } = paint(type, type === 'ray' ? line : [line[1]!], { startMarker: 'arrow', endMarker: 'circle' });
        expect(circles).toHaveLength(0);
        expect(arrows).toHaveLength(1);
        expect(arrows[0]!.tip).toEqual(line[1]);
        expect(arrows[0]!.base[0]).toBeGreaterThan(20);
        expect(shafts[0]![0]![0]).toBeGreaterThan(25);
        expect(shafts[0]![1]![0]).toBeGreaterThanOrEqual(proj.width);
    });

    it('preserves legacy heads and lets None suppress the built-in arrow and path heads', () => {
        expect(paint('trendline', line, { arrowLeft: true, arrowRight: true }).arrows).toHaveLength(2);
        for (const type of ['path', 'arrow'] as const) {
            expect(paint(type, line).arrows.map((a) => a.tip)).toEqual([line[1]]);
            expect(paint(type, line, { endMarker: 'none' }).arrows).toHaveLength(0);
        }
    });

    it('keeps arrows inside a short segment and skips arrows without a direction', () => {
        const { arrows } = paint('trendline', [[10, 10], [13, 10]], { startMarker: 'arrow', endMarker: 'arrow' });
        expect(arrows).toHaveLength(2);
        for (const { base } of arrows) {
            expect(base[0]).toBeGreaterThan(10);
            expect(base[0]).toBeLessThan(13);
        }
        expect(paint('path', [[10, 10], [10, 10]]).arrows).toHaveLength(0);
    });

    it('keeps a brush arrow visible when the last sample is less than a pixel away', () => {
        const { arrows, shafts } = paint('freehand', [[10, 40], [149.9, 40], [150, 40], [150, 40]], { endMarker: 'arrow' });
        expect(arrows[0]!.tip).toEqual([150, 40]);
        expect(arrows[0]!.base[0]).toBeLessThan(145);
        expect(shafts).toHaveLength(1);
        expect(shafts[0]![1]![0]).toBeLessThan(145);
    });

    it('scales dots with the stroke width and keeps closed shapes undecorated', () => {
        const dots = { startMarker: 'circle', endMarker: 'circle' } as const;
        const { circles } = paint('curve', line, dots);
        expect(circles.map((c) => c.center)).toEqual(line);
        expect(circles[0]!.radius).toBeGreaterThan(1);
        expect(paint('curve', line, { ...dots, lineWidth: 6 }).circles[0]!.radius).toBeGreaterThan(circles[0]!.radius);
        expect(paint('arc', [...line, [85, 10]], dots).circles).toHaveLength(0);
    });
});
