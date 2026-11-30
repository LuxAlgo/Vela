import { describe, it, expect } from 'vitest';
import { createDrawing, deserializeDrawing, type Projector, type GannFan, type GannBox } from '../src/core/drawings';

const HR = 3600000;

/** Linear projector: x = time/hour, y = 100 − price, single pane 'price'. */
function fakeProjector(): Projector {
    return {
        xOf: (t) => t / HR,
        yOf: (price, paneId) => (paneId === 'price' ? 100 - price : null),
        pxToPoint: (x, y) => ({ time: x * HR, price: 100 - y }),
        paneIdAtY: () => 'price',
        width: 200,
        height: 100,
    };
}

describe('drawings/gann fan', () => {
    const proj = fakeProjector();

    it('draws a ray per enabled Gann ratio, labelled 1/8 … 8/1', () => {
        const d = createDrawing('gannfan', { paneId: 'price', anchors: [{ time: 0, price: 50 }, { time: 10 * HR, price: 60 }] })! as GannFan;
        expect(d.anchorSchema().min).toBe(2);
        const lines = d.entryLines(proj)!;
        expect(lines.length).toBe(9); // all 9 default ratios enabled
        expect(lines.map((l) => l.numberText)).toEqual(['1/8', '1/4', '1/3', '1/2', '1/1', '2/1', '3/1', '4/1', '8/1']);
        expect(d.editableLevels()!.length).toBe(9);
    });

    it('a disabled level drops its ray', () => {
        const d = createDrawing('gannfan', { paneId: 'price', anchors: [{ time: 0, price: 50 }, { time: 10 * HR, price: 60 }] })! as GannFan;
        d.levels[0]!.enabled = false;
        expect(d.entryLines(proj)!.length).toBe(8);
    });

    it('round-trips its levels through serialize', () => {
        const d = createDrawing('gannfan', { paneId: 'price', anchors: [{ time: 0, price: 50 }, { time: 10 * HR, price: 60 }] })! as GannFan;
        d.levels[4]!.color = '#123456';
        const a = d.serialize();
        const round = deserializeDrawing(a)!;
        expect(round.serialize()).toEqual(a);
        expect((round as GannFan).levels[4]!.color).toBe('#123456');
        expect(a.type).toBe('gannfan');
    });
});

describe('drawings/gann box', () => {
    const proj = fakeProjector();

    it('builds a grid (H+V per ratio) + the 2 diagonals; click-placed; grabbable inside', () => {
        const d = createDrawing('gannbox', { paneId: 'price', anchors: [{ time: 0, price: 40 }, { time: 10 * HR, price: 60 }] })! as GannBox;
        const lines = d.entryLines(proj)!;
        expect(lines.length).toBe(7 * 2 + 2); // 7 ratios × (horizontal + vertical) + 2 diagonals
        expect(d.placementMode()).toBe('click'); // click-move-click, like the plain Rectangle
        expect(d.hitTest(5, 50, proj, 4)).toBe(true); // inside the box (x 0..10, y 40..60)
        expect(d.hitTest(5, 90, proj, 4)).toBe(false);
        expect(d.priceRange()).toEqual({ min: 40, max: 60 });
    });

    it('round-trips through serialize', () => {
        const d = createDrawing('gannbox', { paneId: 'price', anchors: [{ time: 0, price: 40 }, { time: 10 * HR, price: 60 }] })! as GannBox;
        const a = d.serialize();
        expect(deserializeDrawing(a)!.serialize()).toEqual(a);
        expect(a.type).toBe('gannbox');
    });

    it('paints an edited ratio, not the label the level started with', () => {
        const d = createDrawing('gannbox', { paneId: 'price', anchors: [{ time: 0, price: 40 }, { time: 10 * HR, price: 60 }] })! as GannBox;
        d.applySettings({ 'levels.2.ratio': 0.4 });
        const painted = d.entryLines(proj)!.map((l) => l.numberText).filter((t) => t !== '');
        expect(painted).toContain('0.4');
        expect(painted).not.toContain('0.382');
    });

    it('repairs a saved doc whose level kept its old ratio label', () => {
        // 0.10.x seeded every level with `label: String(ratio)` and kept it through a
        // ratio edit, so saved boxes carry a number the grid no longer uses.
        const d = createDrawing('gannbox', { paneId: 'price', anchors: [{ time: 0, price: 40 }, { time: 10 * HR, price: 60 }] })! as GannBox;
        d.applySettings({ 'levels.2.ratio': 0.4 });
        d.levels[2]!.label = '0.382';
        const round = deserializeDrawing(d.serialize())! as GannBox;
        const painted = round.entryLines(proj)!.map((l) => l.numberText).filter((t) => t !== '');
        expect(painted).toContain('0.4');
        expect(painted).not.toContain('0.382');
    });

    it('keeps a custom, non-numeric level label', () => {
        const d = createDrawing('gannbox', { paneId: 'price', anchors: [{ time: 0, price: 40 }, { time: 10 * HR, price: 60 }] })! as GannBox;
        d.applySettings({ 'levels.2.label': 'PDH' });
        const round = deserializeDrawing(d.serialize())! as GannBox;
        expect(round.entryLines(proj)!.map((l) => l.numberText)).toContain('PDH');
    });

    it('a saved level whose old label still matches its ratio follows a later edit', () => {
        // A box saved before any edit carries `label: '0.382'` on its 0.382 level. Read as it
        // is, the label would hold the number at 0.382 the next time the ratio is edited.
        const d = createDrawing('gannbox', { paneId: 'price', anchors: [{ time: 0, price: 40 }, { time: 10 * HR, price: 60 }] })! as GannBox;
        for (const level of d.levels) level.label = String(level.ratio);
        const round = deserializeDrawing(d.serialize())! as GannBox;
        round.applySettings({ 'levels.2.ratio': 0.4 });
        const painted = round.entryLines(proj)!.map((l) => l.numberText).filter((t) => t !== '');
        expect(painted).toContain('0.4');
        expect(painted).not.toContain('0.382');
    });

    it('keeps a number the user typed as a label', () => {
        const d = createDrawing('gannbox', { paneId: 'price', anchors: [{ time: 0, price: 40 }, { time: 10 * HR, price: 60 }] })! as GannBox;
        d.applySettings({ 'levels.1.label': '25' }); // the 0.25 level, labelled as a percent
        const round = deserializeDrawing(d.serialize())! as GannBox;
        expect(round.levels[1]!.label).toBe('25');
        expect(round.entryLines(proj)!.map((l) => l.numberText)).toContain('25');
    });
});

describe('drawings/level labels on the other level tools', () => {
    // The Gann Box and Gann Square repair is theirs alone: a label typed on any other tool's
    // level is the user's, a number included.
    for (const type of ['fibretracement', 'fibchannel', 'gannfan'] as const) {
        it(`${type}: a percent typed as a level's label survives a save and reload`, () => {
            const anchors = [{ time: 0, price: 40 }, { time: 10 * HR, price: 60 }, { time: 5 * HR, price: 70 }];
            const d = createDrawing(type, { paneId: 'price', anchors: type === 'fibchannel' ? anchors : anchors.slice(0, 2) })! as unknown as GannBox;
            const i = d.levels.findIndex((level) => level.ratio !== 0 && level.ratio !== 1);
            const typed = String(Math.round(d.levels[i]!.ratio * 1000) / 10); // "23.6" on the 0.236 level
            d.applySettings({ [`levels.${i}.label`]: typed });
            const round = deserializeDrawing(d.serialize())! as unknown as GannBox;
            expect(round.levels[i]!.label).toBe(typed);
        });
    }
});
