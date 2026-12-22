// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { DARK_THEME } from '../src/core/theme';
import { NativeRenderer } from '../src/renderers/native/NativeRenderer';
import { InputsUI } from '../src/renderers/shared/InputsUI';

afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
});

it('screenshots omit hidden indicator names and close the gap without changing the live legend', () => {
    const plot = document.body.appendChild(document.createElement('div'));
    const ui = new InputsUI(plot, DARK_THEME);
    ui.upsert('fast', 'Fast', [], {});
    ui.upsert('slow', 'Slow', [], {});
    ui.upsert('study', 'Study', [], {}, 'lower');
    ui.setVisible('fast', false);

    // jsdom has no layout. Give the first row a height and the text a known baseline.
    const first = plot.querySelector<HTMLElement>('[data-vela-pane="price"] > div')!;
    first.getBoundingClientRect = () => new DOMRect(0, 0, 120, 22);
    plot.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600);
    const range = document.createRange();
    range.getBoundingClientRect = () => new DOMRect(10, 40, 50, 12);
    vi.spyOn(document, 'createRange').mockReturnValue(range);
    const fillText = vi.fn();
    const noop = () => {};
    const ctx = { fillText, save: noop, restore: noop, scale: noop, fillRect: noop, drawImage: noop, beginPath: noop, rect: noop, fill: noop };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    const renderer = new NativeRenderer();
    Object.assign(renderer, { plot, inputsUI: ui, dataCanvas: { width: 800, height: 600 }, theme: DARK_THEME, computeScales: noop, paintData: noop });

    renderer.screenshotCanvas();
    expect(fillText.mock.calls).toEqual([['Slow', 10, 24], ['Study', 10, 46]]);
    expect(first.style.display).toBe('flex');
    expect(first.textContent).toContain('Fast');

    ui.setVisible('fast', true);
    fillText.mockClear();
    renderer.screenshotCanvas();
    expect(fillText.mock.calls.map(([name]) => name)).toEqual(['Fast', 'Slow', 'Study']);
    ui.destroy();
});
