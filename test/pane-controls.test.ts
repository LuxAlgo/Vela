import { describe, it, expect, vi, afterEach } from 'vitest';
import { PaneControls, type PaneControlView } from '../src/renderers/native/chrome/PaneControls';
import { DARK_THEME } from '../src/core/theme';

interface StubEl {
    tagName: string;
    id: string;
    className: string;
    title: string;
    type: string;
    innerHTML: string;
    textContent: string;
    disabled: boolean;
    dataset: Record<string, string>;
    style: Record<string, string>;
    children: StubEl[];
    parent: StubEl | null;
    appendChild(node: StubEl): StubEl;
    addEventListener(type: string, fn: (e: unknown) => void): void;
    removeEventListener(type: string, fn: (e: unknown) => void): void;
    getBoundingClientRect(): { left: number; top: number; width: number; height: number };
    remove(): void;
}

function makeEl(tagName: string): StubEl {
    let text = '';
    const el: StubEl = {
        tagName,
        id: '',
        className: '',
        title: '',
        type: '',
        innerHTML: '',
        disabled: false,
        dataset: {},
        get textContent() {
            return text;
        },
        set textContent(v: string) {
            text = v;
            el.children.length = 0;
        },
        style: {},
        children: [],
        parent: null,
        appendChild(node) {
            node.parent = el;
            el.children.push(node);
            return node;
        },
        addEventListener() {},
        removeEventListener() {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
        remove() {
            if (el.parent) el.parent.children = el.parent.children.filter((c) => c !== el);
            el.parent = null;
        },
    };
    return el;
}

function stubDocument(): void {
    const head = makeEl('head');
    vi.stubGlobal('document', {
        head,
        getElementById: () => null,
        createElement: (tag: string) => makeEl(tag),
    });
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('PaneControls — themed cluster pill', () => {
    it('paints the hover cluster with theme surface and border tokens and clears both for a solo state chip', () => {
        stubDocument();
        const plot = makeEl('div');
        const panes: PaneControlView[] = [
            { id: 'price', kind: 'price', collapsed: false, maximized: false, top: 0, height: 400, index: 0, count: 2 },
            { id: 'study', kind: 'study', collapsed: true, maximized: false, top: 400, height: 26, index: 1, count: 2 },
        ];
        const controls = new PaneControls(plot as never, DARK_THEME, {
            panes: () => panes,
            rightAxis: () => 60,
            onMove: () => {},
            onToggleCollapse: () => {},
            onToggleMaximize: () => {},
        });

        const root = plot.children[0]!;
        const studyCluster = root.children[1]!;

        // Unhovered collapsed pane: solo expand chip drops both background pill and border ring.
        expect(studyCluster.style.display).toBe('flex');
        expect(studyCluster.style.background).toBe('transparent');
        expect(studyCluster.style.boxShadow).toBe('none');

        // Hovered pane: cluster reveals with theme tokens instead of a hardcoded dark scrim.
        controls.setHoverPane('study');
        expect(studyCluster.style.background).toContain('--vela-surface-elev');
        expect(studyCluster.style.background).not.toContain('rgba(0,0,0');
        expect(studyCluster.style.boxShadow).toContain('--vela-border');

        controls.destroy();
    });
});
