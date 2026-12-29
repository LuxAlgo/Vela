// Sharing out the room beside the price scale between the layers that ask for a strip
// (see `RendererLayerInstance.sideStrip`). Pure arithmetic: the renderer asks the layers,
// narrows the data area by the total and paints each strip in its slot.

/** The most the strips may take together, as a share of the plot without its price scales. */
export const SIDE_STRIPS_MAX_SHARE = 1 / 3;

export interface SideStripRequest<T> {
    layer: T;
    /** The width the layer asked for, CSS px. */
    width: number;
}

export interface SideStripSlot<T> {
    layer: T;
    /** From the left edge of the first strip, CSS px. */
    x: number;
    width: number;
}

/**
 * One slot per request that gets room, left to right in the order asked. Widths are whole
 * pixels. When they add up to more than their share of `room`, all of them shrink alike, so
 * a strip never pushes another one out. An answer that is no positive number asks for nothing.
 */
export function allotSideStrips<T>(asked: ReadonlyArray<SideStripRequest<T>>, room: number): SideStripSlot<T>[] {
    const wanted = asked.filter((r) => Number.isFinite(r.width) && r.width > 0);
    const total = wanted.reduce((sum, r) => sum + r.width, 0);
    const most = Math.max(0, room * SIDE_STRIPS_MAX_SHARE);
    const shrink = total > most ? most / total : 1;
    const slots: SideStripSlot<T>[] = [];
    let x = 0;
    for (const { layer, width } of wanted) {
        const w = shrink < 1 ? Math.floor(width * shrink) : Math.round(width);
        if (w <= 0) continue;
        slots.push({ layer, x, width: w });
        x += w;
    }
    return slots;
}

/** The widest `layer` can be while the others keep their slots: what a drag of its edge stops at. */
export function widestSideStrip<T>(slots: ReadonlyArray<SideStripSlot<T>>, layer: T, room: number): number {
    const others = slots.reduce((sum, s) => (s.layer === layer ? sum : sum + s.width), 0);
    return Math.max(0, Math.floor(room * SIDE_STRIPS_MAX_SHARE) - others);
}

/** The width the slots take together. */
export function sideStripsWidth(slots: ReadonlyArray<SideStripSlot<unknown>>): number {
    const last = slots[slots.length - 1];
    return last ? last.x + last.width : 0;
}
