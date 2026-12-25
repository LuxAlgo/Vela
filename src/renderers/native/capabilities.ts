import type { RendererCapabilities } from '../../core/ports/IChartRenderer';

/**
 * What the native renderer supports. Updated as phases land — P0 declares the
 * eventual target so capability-gated core logic behaves; features not yet
 * drawn are simply blank until their phase ships (tracked behind the playground
 * renderer toggle, with LwC as the parity oracle).
 */
export const NATIVE_CAPABILITIES: RendererCapabilities = {
    panes: true,
    paneManagement: true, // move/merge indicators, reorder + collapse/maximize panes
    fills: 'native', // first-class band primitive (no per-frame polygon rebuild)
    bgcolor: 'native',
    hline: 'native',
    markers: true,
    barcolor: 'native', // per-bar candle color channel
    perPointColor: true, // per-point color as a first-class attribute (no series split)
    drawings: true,
    userDrawings: true, // interactive drawing tools (toolbar + hit-test + handles)
    drawingDepth: true, // drawings share the series' z space (backend-composited interleave layers)
    tables: true, // canvas-painted into the owning indicator's interleave slice
    trades: true, // strategy order-fill markers (arrows + labels + fill-price ticks)
    timelineMarks: true, // host events on a lane above the time axis (glyphs + detail popup)
    inputsUI: true, // reuses the DOM InputsUI
};

/** Whether the environment can create a WebGL2 context (probed once on a throwaway canvas). */
let webgl2Probe: boolean | null = null;
export function supportsWebGL2(): boolean {
    if (webgl2Probe !== null) return webgl2Probe;
    try {
        const c = document.createElement('canvas');
        const gl = c.getContext('webgl2');
        webgl2Probe = !!gl;
        gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
        webgl2Probe = false;
    }
    return webgl2Probe;
}
