// Saved indicator settings: named templates per indicator and the default a new copy starts
// from — plain JSON that survives untrusted input.
import { describe, it, expect } from 'vitest';
import { IndicatorPresetStore, presetValuesFor, sanitizeIndicatorPresets, scriptPresetKey } from '../src/core/indicator-presets';

const store = (): { s: IndicatorPresetStore; keys: string[] } => {
    const keys: string[] = [];
    return { s: new IndicatorPresetStore((k) => keys.push(k)), keys };
};

describe('saved indicator templates', () => {
    it('saving a name that already exists, in any case, replaces that template in its place', () => {
        const { s } = store();
        s.saveTemplate('native:rsi', 'Swing', { inputs: { length: 21 } });
        s.saveTemplate('native:rsi', 'Scalp', { inputs: { length: 7 } });
        s.saveTemplate('native:rsi', 'SWING', { inputs: { length: 28 } });
        expect(s.templates('native:rsi')).toEqual([
            { name: 'SWING', inputs: { length: 28 } },
            { name: 'Scalp', inputs: { length: 7 } },
        ]);
    });

    it('deleting the last template of an indicator leaves nothing saved for it', () => {
        const { s } = store();
        s.saveTemplate('native:rsi', 'Swing', { inputs: { length: 21 } });
        s.removeTemplate('native:rsi', 'swing');
        expect(s.get()).toEqual({});
    });

    it('a default can be set and cleared without touching the templates', () => {
        const { s } = store();
        s.saveTemplate('native:rsi', 'Swing', { inputs: { length: 21 } });
        s.setDefault('native:rsi', { inputs: { length: 21 } });
        expect(s.defaultOf('native:rsi')).toEqual({ inputs: { length: 21 } });
        s.setDefault('native:rsi', null);
        expect(s.defaultOf('native:rsi')).toBeNull();
        expect(s.templates('native:rsi')).toHaveLength(1);
    });

    it('preserves distinct long script titles when restoring templates and defaults', () => {
        const { s } = store();
        const title = 'A'.repeat(200);
        const first = scriptPresetKey('pine', title + '1')!;
        const second = scriptPresetKey('pine', title + '2')!;
        s.saveTemplate(first, 'Swing', { inputs: { length: 21 } });
        s.setDefault(second, { inputs: { length: 7 } });

        const restored = store().s;
        restored.replace(s.get());
        expect(restored.templates(first)).toEqual([{ name: 'Swing', inputs: { length: 21 } }]);
        expect(restored.defaultOf(second)).toEqual({ inputs: { length: 7 } });
    });

    it('a blank name saves nothing', () => {
        const { s, keys } = store();
        s.saveTemplate('native:rsi', '   ', { inputs: { length: 21 } });
        expect(s.get()).toEqual({});
        expect(keys).toEqual([]);
    });

    it('what is handed out is a copy: editing it changes nothing saved', () => {
        const { s } = store();
        s.saveTemplate('native:rsi', 'Swing', { inputs: { length: 21 } });
        s.templates('native:rsi')[0]!.inputs.length = 99;
        s.get()['native:rsi']!.templates![0]!.inputs.length = 99;
        expect(s.templates('native:rsi')[0]!.inputs.length).toBe(21);
    });

    it('restoring the same settings again announces nothing; a changed set names only what changed', () => {
        const { s, keys } = store();
        const doc = { 'native:rsi': { default: { inputs: { length: 21 } } }, 'native:sma': { templates: [{ name: 'A', inputs: { length: 5 } }] } };
        s.replace(doc);
        expect(keys.sort()).toEqual(['native:rsi', 'native:sma']);
        keys.length = 0;
        s.replace(JSON.parse(JSON.stringify(doc)));
        expect(keys).toEqual([]);
        s.replace({ 'native:rsi': doc['native:rsi'] });
        expect(keys).toEqual(['native:sma']);
    });
});

describe('untrusted saved settings', () => {
    it('keeps good entries and drops malformed keys, names and values', () => {
        const out = sanitizeIndicatorPresets({
            'native:rsi': {
                templates: [
                    { name: ' Swing ', inputs: { length: 21, color: '#f00', bad: { x: 1 }, nan: Number.NaN } },
                    { name: '', inputs: { length: 3 } },
                    { inputs: { length: 4 } },
                    'junk',
                ],
                default: { inputs: { length: 14 }, props: { precision: 2, junk: [1] } },
            },
            '': { default: { inputs: { a: 1 } } },
            'native:empty': { templates: [], default: { inputs: {} } },
            'native:list': [],
        });
        expect(out).toEqual({
            'native:rsi': {
                templates: [{ name: 'Swing', inputs: { length: 21, color: '#f00' } }],
                default: { inputs: { length: 14 }, props: { precision: 2 } },
            },
        });
    });

    it('anything that is not an object reads as nothing saved', () => {
        expect(sanitizeIndicatorPresets(null)).toEqual({});
        expect(sanitizeIndicatorPresets([1, 2])).toEqual({});
        expect(sanitizeIndicatorPresets('x')).toEqual({});
    });
});

describe('laying saved settings over an indicator', () => {
    const schema = [
        { key: 'length', title: 'Length', type: 'int' as const, defval: 14 },
        { key: 'source', title: 'Source', type: 'source' as const, defval: 'close' },
    ];

    it('inputs the indicator no longer declares are ignored, missing ones take their default', () => {
        expect(presetValuesFor(schema, { length: 21, gone: 5 })).toEqual({ length: 21, source: 'close' });
    });

    it('uses the current defaults when an option disappears or a numeric range narrows', () => {
        const revised = [
            { key: 'length', title: 'Length', type: 'int', defval: 14, min: 2, max: 30 },
            { key: 'average', title: 'Average', type: 'string', defval: 'EMA', options: ['EMA', 'SMA'] },
        ] as const;
        for (const length of [1, 2.5, 60]) {
            expect(presetValuesFor(revised, { length, average: 'WMA' })).toEqual({ length: 14, average: 'EMA' });
        }
        expect(presetValuesFor(revised, { length: 30, average: 'SMA' })).toEqual({ length: 30, average: 'SMA' });
    });

    it('keeps valid multiple choices and applies the current locked options', () => {
        const choices = [
            { key: 'lines', title: 'Lines', type: 'string', defval: 'A', options: ['A', 'B', 'C'], multiple: { separator: '|', locked: ['A'] } },
        ] as const;
        expect(presetValuesFor(choices, { lines: 'B|Old|C' })).toEqual({ lines: 'A|B|C' });
    });

    it('a script with no declared title has no key', () => {
        expect(scriptPresetKey('pine', '  ')).toBeNull();
        expect(scriptPresetKey('pine', 'My RSI')).toBe('script:pine:My RSI');
    });
});
