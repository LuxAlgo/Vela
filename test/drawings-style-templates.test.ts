// Saved styles: a tool's named looks (line, label and per-type settings) that the settings panel
// applies in one click. They are listed per tool, replaced by name, and round-trip through
// `toolTemplates()` / `setToolTemplates()` so a host can keep them.
import { describe, it, expect } from 'vitest';
import { TypedEventBus } from '../src/core/events/EventBus';
import type { VelaEventMap } from '../src/core/events/types';
import { DrawingController } from '../src/core/drawings/DrawingController';
import { applyToolDefaults, captureToolDefaults, captureToolTemplate, createDrawing, type DrawingIntent, type DrawingToolTemplate, type IDrawingsRendererPort } from '../src/core/drawings';
import type { IChartRenderer } from '../src/core/ports/IChartRenderer';

class FakePort implements IDrawingsRendererPort {
    pushed: Partial<Record<string, DrawingToolTemplate[]>> = {};
    private cb: ((i: DrawingIntent) => void) | null = null;
    setToolbar(): void {}
    showToolbar(): void {}
    syncDrawings(): void {}
    setActiveTool(): void {}
    setSelection(): void {}
    openSettings(): void {}
    setToolTemplates(map: Partial<Record<string, DrawingToolTemplate[]>>): void {
        this.pushed = map;
    }
    onDrawingIntent(cb: (i: DrawingIntent) => void): () => void {
        this.cb = cb;
        return () => (this.cb = null);
    }
    fire(i: DrawingIntent): void {
        this.cb?.(i);
    }
}

function setup() {
    const port = new FakePort();
    const events = new TypedEventBus<VelaEventMap>();
    const renderer = { capabilities: { userDrawings: true }, userDrawingsPort: port } as unknown as IChartRenderer;
    const ctrl = new DrawingController(renderer, events, undefined);
    const announced: string[] = [];
    events.on('drawing:templates', ({ type }) => announced.push(type));
    return { port, ctrl, announced };
}

const RED = { style: { lineColor: '#ff0000', lineWidth: 3 } };
const BLUE = { style: { lineColor: '#0000ff' } };

describe('saved styles for a drawing tool', () => {
    it('copies only text styling and saved words, keeping the target’s own metadata intact', () => {
        const text = { value: 'Weekly', size: 'large', hAlign: 'right', vAlign: 'top', place: 'end', side: 'below', italic: true } as const;
        const source = { ...text, owner: 'source', extra: { label: 'High' } };
        const target = { ...text, value: '', owner: 'target' };
        const line = createDrawing('hray', { paneId: 'price', anchors: [{ time: 0, price: 1 }], text: source })!;
        expect(captureToolTemplate(line).text).toEqual(text);
        const other = createDrawing('hray', { paneId: 'price', anchors: [{ time: 0, price: 2 }], text: target })!;
        applyToolDefaults(other, { text: source });
        expect(other.text).toMatchObject({ ...text, owner: 'target' });
        expect(other.text).not.toHaveProperty('extra');
        const { ctrl } = setup();
        ctrl.setToolDefaults({ hray: { text: source } });
        ctrl.setToolTemplates({ hray: [{ name: 'Old', settings: { text: source } }] });
        expect(ctrl.toolDefaults().hray?.text).not.toHaveProperty('owner');
        expect(ctrl.toolTemplates().hray?.[0]?.settings.text).toEqual(text);
    });

    it('a style saved from the settings panel is listed for its tool and shown in the panel', () => {
        const { port, ctrl, announced } = setup();
        port.fire({ kind: 'template-save', type: 'trendline', name: 'Weekly', settings: RED });
        expect(ctrl.toolTemplates()).toEqual({ trendline: [{ name: 'Weekly', settings: RED }] });
        expect(port.pushed.trendline).toEqual([{ name: 'Weekly', settings: RED }]);
        expect(announced).toEqual(['trendline']);
    });

    it('saving under a name already in use replaces that style where it stands in the list', () => {
        const { ctrl } = setup();
        ctrl.saveToolTemplate('trendline', 'Weekly', RED);
        ctrl.saveToolTemplate('trendline', 'Daily', BLUE);
        ctrl.saveToolTemplate('trendline', 'Weekly', BLUE);
        expect(ctrl.toolTemplates().trendline?.map((t) => [t.name, t.settings.style?.lineColor])).toEqual([
            ['Weekly', '#0000ff'],
            ['Daily', '#0000ff'],
        ]);
    });

    it('deleting a style removes only that one', () => {
        const { port, ctrl } = setup();
        ctrl.saveToolTemplate('box', 'Demand', RED);
        ctrl.saveToolTemplate('box', 'Supply', BLUE);
        port.fire({ kind: 'template-remove', type: 'box', name: 'Demand' });
        expect(ctrl.toolTemplates().box?.map((t) => t.name)).toEqual(['Supply']);
        ctrl.removeToolTemplate('box', 'Supply');
        expect(ctrl.toolTemplates()).toEqual({});
    });

    it('a style without a name is not saved', () => {
        const { ctrl } = setup();
        ctrl.saveToolTemplate('trendline', '   ', RED);
        expect(ctrl.toolTemplates()).toEqual({});
    });

    it('the saved styles round-trip to another chart, dropping malformed entries and keeping a tool that is not registered', () => {
        const a = setup();
        a.ctrl.saveToolTemplate('trendline', 'Weekly', RED);
        const saved = JSON.parse(JSON.stringify(a.ctrl.toolTemplates()));

        const b = setup();
        // `latertool` belongs to a plugin that is not loaded here: its styles stay for the day it is.
        b.ctrl.setToolTemplates({ ...saved, latertool: [{ name: 'x', settings: RED }], box: [{ name: '' }, 'junk', { name: 'Ok', settings: BLUE }] });
        expect(b.ctrl.toolTemplates()).toEqual({ trendline: [{ name: 'Weekly', settings: RED }], latertool: [{ name: 'x', settings: RED }], box: [{ name: 'Ok', settings: BLUE }] });
        expect(b.announced.sort()).toEqual(['box', 'latertool', 'trendline']);
    });

    it('a saved fib style keeps its levels', () => {
        const fib = createDrawing('fibretracement', { paneId: 'price', anchors: [{ time: 0, price: 1 }, { time: 1, price: 2 }] })!;
        fib.applyProps({ levels: [{ ratio: 0.705, color: '#123456', enabled: true }] });
        const { ctrl } = setup();
        ctrl.saveToolTemplate('fibretracement', 'OTE only', captureToolDefaults(fib));
        expect(ctrl.toolTemplates().fibretracement?.[0]?.settings.props?.levels).toEqual([{ ratio: 0.705, color: '#123456', enabled: true }]);
    });
});

describe("a saved style's words", () => {
    const text = (value: string) =>
        createDrawing('text', { paneId: 'price', anchors: [{ time: 0, price: 1 }], text: { value, size: 'large', hAlign: 'left', vAlign: 'top', color: '#f7c948' } })!;

    it('a style saved from a labelled drawing keeps its words through a reload', () => {
        const a = setup();
        a.port.fire({ kind: 'template-save', type: 'text', name: 'Breakout', settings: captureToolTemplate(text('Breakout level')) });
        // A reload: the host hands the saved styles, as JSON, to a fresh chart.
        const b = setup();
        b.ctrl.setToolTemplates(JSON.parse(JSON.stringify(a.ctrl.toolTemplates())));
        const style = b.ctrl.toolTemplates().text?.[0];
        expect(style?.settings.text?.value).toBe('Breakout level');
        expect(b.port.pushed.text?.[0]?.settings.text?.value).toBe('Breakout level');
        const blank = text('');
        applyToolDefaults(blank, style!.settings);
        expect(blank.text?.value).toBe('Breakout level');
        expect(blank.text?.color).toBe('#f7c948');
    });

    it("a style with words replaces the drawing's words; one without words keeps them", () => {
        const labelled = text('Old note');
        applyToolDefaults(labelled, captureToolTemplate(text('Breakout level')));
        expect(labelled.text?.value).toBe('Breakout level');
        // A style saved before styles kept words, or saved from an empty label.
        const kept = text('My note');
        applyToolDefaults(kept, { text: { color: '#ff0000' } });
        applyToolDefaults(kept, captureToolTemplate(text('')));
        expect(kept.text?.value).toBe('My note');
        expect(kept.text?.color).toBe('#f7c948');
    });

    it('a label of only spaces is not saved as words', () => {
        expect(captureToolTemplate(text('   ')).text).not.toHaveProperty('value');
        const { ctrl } = setup();
        ctrl.setToolTemplates({ text: [{ name: 'Blank', settings: { text: { value: ' \n ', color: '#fff' } } }] });
        expect(ctrl.toolTemplates().text?.[0]?.settings.text).toEqual({ color: '#fff' });
    });

    it("a tool's remembered settings never carry words, so the next drawing starts empty", () => {
        const { ctrl } = setup();
        expect(captureToolDefaults(text('Breakout level')).text).not.toHaveProperty('value');
        ctrl.setToolDefaults({ text: { text: { value: 'Leaked', color: '#fff' } } });
        expect(ctrl.toolDefaults().text?.text).toEqual({ color: '#fff' });
    });
});
