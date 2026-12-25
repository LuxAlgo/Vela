// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { PaneControls, type PaneControlView } from '../src/renderers/native/chrome/PaneControls';

it.each(['collapsed', 'maximized'])('allows host styling without covering a %s pane’s standalone button', (state) => {
    const plot = document.createElement('div');
    const css = document.createElement('style');
    css.textContent = '.vela-control-cluster:not(.vela-control-solo) { background: teal; } .vela-pc-btn { width: 23px; }';
    document.head.append(css);
    document.body.append(plot);
    const pane: PaneControlView = {
        id: 'study', kind: 'study', collapsed: state === 'collapsed', maximized: state === 'maximized', top: 0, height: 26, index: 1, count: 2,
    };
    const controls = new PaneControls(plot, {
        panes: () => [pane], rightAxis: () => 0,
        onMove: vi.fn(), onToggleCollapse: vi.fn(), onToggleMaximize: vi.fn(),
    });
    try {
        const chip = plot.querySelector('.vela-pc-on')!;
        const cluster = chip.parentElement!;
        controls.setHoverPane(pane.id);
        expect(getComputedStyle(cluster).backgroundColor).toBe('rgb(0, 128, 128)');
        expect(getComputedStyle(chip).width).toBe('23px');
        controls.setHoverPane(null);
        expect(getComputedStyle(cluster).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    } finally {
        controls.destroy();
        plot.remove();
        css.remove();
    }
});
