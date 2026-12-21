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

    .vela-control-cluster:not(.vela-control-solo) {
        background: color-mix(in srgb, ${t.surface.elev} 65%, transparent);
        outline: 1px solid ${t.border};
        outline-offset: -1px;
        backdrop-filter: blur(2px);
    }

    .vela-cc-btn, .vela-pc-btn {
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
    .vela-cc-btn svg, .vela-pc-btn svg { display: block; }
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
