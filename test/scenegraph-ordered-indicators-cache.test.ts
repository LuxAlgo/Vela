import { describe, it, expect } from 'vitest';
import { SceneGraph } from '../src/renderers/native/core/SceneGraph';
import type { IndicatorModel } from '../src/core/model/indicator';

function makeModel(id: string, paneId: string): IndicatorModel {
    return {
        id,
        title: id,
        overlay: true,
        paneId,
        series: [],
        fills: [],
        backgrounds: [],
        priceLines: [],
        inputs: [],
        inputValues: {},
    } as unknown as IndicatorModel;
}

describe('SceneGraph.orderedIndicatorsForPane cache', () => {
    it('returns the same cached array reference on repeated calls', () => {
        const scene = new SceneGraph();
        scene.ensurePane('price', 'price', 0, 3);
        scene.indicators.set('a', makeModel('a', 'price'));
        scene.assignIndicatorZ('a');

        const first = scene.orderedIndicatorsForPane('price');
        const second = scene.orderedIndicatorsForPane('price');
        expect(second).toBe(first);
    });

    it('invalidates cache on direct scene.indicators.set()', () => {
        const scene = new SceneGraph();
        scene.ensurePane('price', 'price', 0, 3);
        scene.indicators.set('a', makeModel('a', 'price'));
        scene.assignIndicatorZ('a');

        const before = scene.orderedIndicatorsForPane('price');
        scene.indicators.set('b', makeModel('b', 'price'));
        scene.assignIndicatorZ('b');
        const after = scene.orderedIndicatorsForPane('price');

        expect(after).not.toBe(before);
        expect(after.map((m) => m.id)).toEqual(['b', 'a']);
    });

    it('invalidates cache on direct scene.indicators.delete()', () => {
        const scene = new SceneGraph();
        scene.ensurePane('price', 'price', 0, 3);
        scene.indicators.set('a', makeModel('a', 'price'));
        scene.assignIndicatorZ('a');

        const before = scene.orderedIndicatorsForPane('price');
        scene.indicators.delete('a');
        const after = scene.orderedIndicatorsForPane('price');

        expect(after).not.toBe(before);
        expect(after).toEqual([]);
    });

    it('invalidates cache on direct scene.indicators.clear()', () => {
        const scene = new SceneGraph();
        scene.ensurePane('price', 'price', 0, 3);
        scene.indicators.set('a', makeModel('a', 'price'));
        scene.assignIndicatorZ('a');

        const before = scene.orderedIndicatorsForPane('price');
        scene.indicators.clear();
        const after = scene.orderedIndicatorsForPane('price');

        expect(after).not.toBe(before);
        expect(after).toEqual([]);
    });

    it('assignIndicatorZ puts newer indicators before older ones (ascending z)', () => {
        const scene = new SceneGraph();
        scene.ensurePane('price', 'price', 0, 3);
        scene.indicators.set('first', makeModel('first', 'price'));
        scene.assignIndicatorZ('first');
        const order1 = scene.orderedIndicatorsForPane('price');

        scene.indicators.set('second', makeModel('second', 'price'));
        scene.assignIndicatorZ('second');
        const order2 = scene.orderedIndicatorsForPane('price');

        expect(order1.map((m) => m.id)).toEqual(['first']);
        expect(order2.map((m) => m.id)).toEqual(['second', 'first']);
        expect(order2).not.toBe(order1);
    });

    it('bringIndicatorToFront and sendIndicatorToBack update ascending z order and invalidate cache', () => {
        const scene = new SceneGraph();
        scene.ensurePane('price', 'price', 0, 3);
        scene.indicators.set('a', makeModel('a', 'price'));
        scene.indicators.set('b', makeModel('b', 'price'));
        scene.assignIndicatorZ('a');
        scene.assignIndicatorZ('b');

        const before = scene.orderedIndicatorsForPane('price');
        expect(before.map((m) => m.id)).toEqual(['b', 'a']);

        scene.bringIndicatorToFront('b');
        const front = scene.orderedIndicatorsForPane('price');
        expect(front).not.toBe(before);
        expect(front.map((m) => m.id)).toEqual(['a', 'b']);

        scene.sendIndicatorToBack('b');
        const back = scene.orderedIndicatorsForPane('price');
        expect(back).not.toBe(front);
        expect(back.map((m) => m.id)).toEqual(['b', 'a']);
    });

    it('setIndicatorZ updates order and invalidates cache', () => {
        const scene = new SceneGraph();
        scene.ensurePane('price', 'price', 0, 3);
        scene.indicators.set('a', makeModel('a', 'price'));
        scene.indicators.set('b', makeModel('b', 'price'));
        scene.assignIndicatorZ('a');
        scene.assignIndicatorZ('b');

        const before = scene.orderedIndicatorsForPane('price');
        expect(before.map((m) => m.id)).toEqual(['b', 'a']);

        scene.setIndicatorZ('a', 100);
        const after = scene.orderedIndicatorsForPane('price');
        expect(after).not.toBe(before);
        expect(after.map((m) => m.id)).toEqual(['b', 'a']);
    });

    it('invalidateIndicatorsOrder exposes manual invalidation for paneId mutations', () => {
        const scene = new SceneGraph();
        scene.ensurePane('price', 'price', 0, 3);
        const model = makeModel('a', 'price');
        scene.indicators.set('a', model);
        scene.assignIndicatorZ('a');

        const before = scene.orderedIndicatorsForPane('price');
        model.paneId = 'study';
        scene.invalidateIndicatorsOrder();
        const after = scene.orderedIndicatorsForPane('price');

        expect(after).not.toBe(before);
        expect(after).toEqual([]);
    });
});
