import { describe, it, expect } from 'vitest';
import { computeBesidePlacement, MIN_BESIDE_ROOM } from '../src/renderers/native/drawings/DrawingSettingsPanel';

describe('computeBesidePlacement — DrawingSettingsPanel beside-toolbar geometry', () => {
    it('falls back over the toolbar instead of squishing a tall Fib panel when toolbar sits near mid-chart', () => {
        // 720px chart, toolbar near vertical center: 310px above, 334px below.
        // Previously MIN_ROOM = 200 clamped a 560px Fib Retracement panel to maxHeight = 334px,
        // leaving ~1.3 visible level rows between header, style block, and footer.
        const placed = computeBesidePlacement(1200, 720, 360, 560, { x: 400, y: 330, w: 320, h: 36 }, null);
        expect(placed.maxHeight).toBeUndefined();
        expect(placed.bottom).toBeUndefined();
        expect(placed.top).toBe(148); // clamped cleanly inside [12, 720 - 560 - 12]
        expect(placed.left).toBe(400);
    });

    it('keeps a short panel beside the toolbar when its natural height fits cleanly', () => {
        // Same mid-chart toolbar (334px below), but a 260px Trendline panel fits without scrolling.
        const placed = computeBesidePlacement(1200, 720, 360, 260, { x: 400, y: 330, w: 320, h: 36 }, null);
        expect(placed.top).toBe(330 + 36 + 8);
        expect(placed.maxHeight).toBe(334);
    });

    it('keeps a tall panel beside the toolbar when that side offers at least MIN_BESIDE_ROOM px', () => {
        // Toolbar near top of a 720px chart: 584px room below (> MIN_BESIDE_ROOM).
        const placed = computeBesidePlacement(1200, 720, 360, 620, { x: 200, y: 80, w: 320, h: 36 }, null);
        expect(placed.top).toBe(80 + 36 + 8);
        expect(placed.maxHeight).toBeGreaterThanOrEqual(MIN_BESIDE_ROOM);
    });

    it('prefers the side away from the drawing when both sides fit', () => {
        const bar = { x: 200, y: 400, w: 320, h: 36 };
        const drawingBelow = { x: 200, y: 500, w: 100, h: 80 };
        const placed = computeBesidePlacement(1200, 900, 360, 240, bar, drawingBelow);
        expect(placed.bottom).toBe(900 - 400 + 8);
        expect(placed.top).toBeUndefined();
    });

    it('clamps fallback top cleanly to the top edge on a very short chart', () => {
        const placed = computeBesidePlacement(800, 360, 360, 560, { x: 100, y: 160, w: 300, h: 36 }, null);
        expect(placed.maxHeight).toBeUndefined();
        expect(placed.top).toBe(12);
    });
});
