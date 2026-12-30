import type { Drawing } from '../../../core/drawings';
import { lineMarker, MARKER_FIELDS, type LineMarker, type MarkerSide } from '../../../core/drawings/markers';

const TIPS: Record<LineMarker, string> = {
    none: '<path d="M10 12H21"/>',
    circle: '<path d="M10 12H16"/><circle cx="18" cy="12" r="3.75" fill="currentColor" stroke="none"/>',
    arrow: '<path d="M10 12H14"/><path d="M13 7.5 22 12 13 16.5Z" fill="currentColor" stroke="none"/>',
};

/** Fade the shaft toward the opposite end so even two plain ends look distinct. */
function markerIcon(side: MarkerSide, marker: LineMarker): string {
    const mirror = side === 'start' ? ' transform="translate(24 0) scale(-1 1)"' : '';
    return `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><g${mirror}><path opacity=".3" d="M2 12h1"/><path opacity=".6" d="M6 12h1"/>${TIPS[marker]}</g></svg>`;
}

export const MARKER_CONTROLS = MARKER_FIELDS.map(({ path, label, options }) => {
    const side = path === 'style.startMarker' ? 'start' : 'end';
    return {
        path,
        label,
        read: (d: Drawing) => lineMarker(d, side),
        options: options.map((o) => ({ ...o, html: markerIcon(side, o.value) })),
    };
});
