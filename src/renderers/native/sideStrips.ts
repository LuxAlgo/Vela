// Sharing out the room beside the price scale between the layers that ask for a strip
// (see `RendererLayerInstance.sideStrip`). Pure arithmetic: the renderer asks the layers,
// narrows the data area by the total and paints each strip in its slot.

/** The most the strips may take together, as a share of the plot without its price scales. */
export const SIDE_STRIPS_MAX_SHARE = 1 / 3;

export interface SideStripRequest<T> {
    layer: T;
    /** The width the layer asked for, CSS px, or the width of each of its columns. */
    width: number | readonly number[];
}

export interface SideStripSlot<T> {
    layer: T;
    /** From the left edge of the first strip, CSS px. */
    x: number;
    width: number;
    /** The width of each column, left to right, as many as were asked for. They add up to `width`. */
    columns: readonly number[];
}

/** The left edge of a column of a strip: what a drag takes hold of. */
export interface SideStripEdge<T> {
    layer: T;
    column: number;
}

const wanted = (width: number): number => (Number.isFinite(width) && width > 0 ? width : 0);
const sum = (widths: readonly number[]): number => widths.reduce((total, w) => total + w, 0);

/**
 * One slot per request that gets room, left to right in the order asked. Widths are whole
 * pixels. When they add up to more than their share of `room`, every column shrinks alike, so
 * a strip never pushes another one out. An answer that is no positive number asks for nothing;
 * a column that asks for nothing keeps its place in the list, 0 wide.
 */
export function allotSideStrips<T>(asked: ReadonlyArray<SideStripRequest<T>>, room: number): SideStripSlot<T>[] {
    const lists = asked.map(({ layer, width }) => ({ layer, columns: (typeof width === 'number' ? [width] : width).map(wanted) }));
    const total = sum(lists.map((l) => sum(l.columns)));
    const most = Math.max(0, room * SIDE_STRIPS_MAX_SHARE);
    const shrink = total > most ? most / total : 1;
    const slots: SideStripSlot<T>[] = [];
    let x = 0;
    for (const { layer, columns: asks } of lists) {
        const columns = asks.map((w) => (shrink < 1 ? Math.floor(w * shrink) : Math.round(w)));
        const width = sum(columns);
        if (width <= 0) continue;
        slots.push({ layer, x, width, columns });
        x += width;
    }
    return slots;
}

/** Where the left edge of a column stands, from the left edge of the first strip. */
export function sideStripEdgeX(slot: SideStripSlot<unknown>, column: number): number {
    return slot.x + sum(slot.columns.slice(0, column));
}

/** The widest a column can be while every other one, of its strip and of the others, keeps its
 *  width: what a drag of its edge stops at. */
export function widestColumn<T>(slots: ReadonlyArray<SideStripSlot<T>>, edge: SideStripEdge<T>, room: number): number {
    const own = slots.find((s) => s.layer === edge.layer)?.columns[edge.column] ?? 0;
    return Math.max(0, Math.floor(room * SIDE_STRIPS_MAX_SHARE) - (sideStripsWidth(slots) - own));
}

/** The width the slots take together. */
export function sideStripsWidth(slots: ReadonlyArray<SideStripSlot<unknown>>): number {
    const last = slots[slots.length - 1];
    return last ? last.x + last.width : 0;
}
