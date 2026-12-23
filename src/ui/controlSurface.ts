import { css } from '@luxalgo/vela-ui/css';
import { t } from '@luxalgo/vela-ui/t';
import { injectChromeStyles } from './chromeStyles';

const CSS = css`@layer vela.chrome {
    .vela-control-cluster {
        position: absolute;
        gap: 2px;
        padding: 2px;
        border-radius: ${t.radius.md};
        pointer-events: auto;
        color: color-mix(in srgb, ${t.fg} 80%, transparent);
    }

    /* A filtered parent can soften its icons at fractional display scales. */
    .vela-control-cluster:not(.vela-control-solo)::before {
        content: '';
        position: absolute;
        inset: 0;
        pointer-events: none;
        border-radius: inherit;
        background: color-mix(in srgb, ${t.surface.elev} 65%, transparent);
        outline: 1px solid ${t.border};
        outline-offset: -1px;
        backdrop-filter: blur(2px);
    }

    .vela-cc-btn, .vela-pc-btn {
        position: relative;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 20px;
        height: 20px;
        padding: 0;
        border: none;
        border-radius: ${t.radius.sm};
        background: transparent;
        color: inherit;
        font-size: 12px;
        line-height: 0;
        cursor: pointer;
    }
    /* At 1x an odd icon size centers the thin zoom strokes on a single pixel. */
    @media (resolution: 1dppx) {
        .vela-cc-btn, .vela-pc-btn { font-size: 13px; }
    }
    .vela-cc-btn svg, .vela-pc-btn svg { display: block; }
    /* Smooth the thin curve at low density without changing the shared 1em icon size. */
    @media (resolution <= 1.25dppx) {
        .vela-cc-btn[data-icon='reset'] svg {
            flex-shrink: 0;
            width: 2em;
            height: 2em;
            transform: scale(0.5);
            will-change: transform;
        }
    }
    :where(.vela-cc-btn, .vela-pc-btn:enabled):hover { background: ${t.active}; color: ${t.fg.bright}; }
    .vela-cc-on, .vela-pc-on { background: ${t.selected.bg}; color: ${t.selected.fg}; }
    .vela-pc-btn:disabled { opacity: 0.3; cursor: default; }
    .vela-cc-grip { cursor: grab; touch-action: none; }
    .vela-cc-grip:active { cursor: grabbing; }

    /* Keep the expand or restore button in its usual slot when the group hides. */
    .vela-control-solo .vela-pc-btn:not(.vela-pc-on) { visibility: hidden; }
}`;

/** Chart and pane controls inherit their colors from the surrounding chart. */
export function createControlCluster(doc: Document): HTMLDivElement {
    injectChromeStyles('vela-control-cluster', CSS, doc);
    const cluster = doc.createElement('div');
    cluster.className = 'vela-control-cluster';
    return cluster;
}
