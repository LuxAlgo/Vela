import type { LineStyle } from '../model/series';
import { ACCENT_BRIGHT } from '../palette';
import type { LineMarker } from './markers';

/**
 * The cosmetic payload shared by every drawing (the "settings" a user edits).
 * Reuses the Pine {@link LineStyle} so dash patterns resolve through the same
 * `dashPattern()` helper the renderer already uses.
 */
export interface DrawingStyle {
    lineColor: string;
    lineWidth: number;
    lineStyle: LineStyle;
    /** Fill (box / closed path); `undefined` ⇒ no fill. */
    fillColor?: string;
    /** Fill opacity 0..1 (applied over `fillColor`). */
    fillOpacity?: number;
    /** Marker at the first point of an open stroke, or the finite end of a ray. */
    startMarker?: LineMarker;
    /** Marker at the last point of an open stroke. Use 'none' to remove a default arrow. */
    endMarker?: LineMarker;
    /** Legacy start arrow on Trend Line and Arrow, used when startMarker is absent. */
    arrowLeft?: boolean;
    /** Legacy end arrow on Trend Line and Arrow, used when endMarker is absent. */
    arrowRight?: boolean;
    /** Run the line past its first anchor to the chart edge (trend line). */
    extendLeft?: boolean;
    /** Run the line past its second anchor to the chart edge (trend line). */
    extendRight?: boolean;
    /** Keep the drawing's prices on the price scale (its highest and lowest points). Absent:
     *  the drawing type's own default (on for horizontal lines and rays, off otherwise). */
    priceLabels?: boolean;
}

/** An explicit legacy arrow setting still overrides a marker from a previous edit or tool default. */
export function mergeDrawingStyle(base: DrawingStyle, patch: Partial<DrawingStyle>): DrawingStyle {
    const style = { ...base, ...patch };
    if (patch.arrowLeft !== undefined && patch.startMarker === undefined) delete style.startMarker;
    if (patch.arrowRight !== undefined && patch.endMarker === undefined) delete style.endMarker;
    return style;
}

/** A drawing's editable text/annotation block. */
export interface DrawingText {
    value: string;
    /** `undefined` ⇒ auto-contrast against the fill/background. */
    color?: string;
    size: 'tiny' | 'small' | 'normal' | 'large' | 'huge' | 'auto';
    hAlign: 'left' | 'center' | 'right';
    vAlign: 'top' | 'center' | 'bottom';
    bold?: boolean;
    italic?: boolean;
    /** Where a line's label sits along it (line tools). Absent: the middle of a two-point line,
     *  the start of a horizontal ray, beside a horizontal line's handle. */
    place?: 'start' | 'middle' | 'end';
    /** Which side of the line its label sits on (line tools); absent = above. */
    side?: 'above' | 'below';
}

/** Whether a stroke color explicitly has zero opacity. */
export function isTransparentStrokeColor(color: string): boolean {
    const value = color.trim().toLowerCase();
    if (value === 'transparent' || /^#(?:[0-9a-f]{3}0|[0-9a-f]{6}00)$/.test(value)) return true;

    const alpha = (/\/\s*([^()/]+)\)$/.exec(value)?.[1]
        ?? /^(?:rgba?|hsla?)\([^,]+,[^,]+,[^,]+,([^,()]+)\)$/.exec(value)?.[1])?.trim();
    return alpha === 'none' || (alpha !== undefined && Number.parseFloat(alpha) <= 0);
}

/** The default drawing accent — the Vela logo blue. */
export const DEFAULT_DRAWING_COLOR = ACCENT_BRIGHT;

/** A neutral default style — concrete tools override via their `defaultStyle`. */
export function defaultStyle(): DrawingStyle {
    return { lineColor: DEFAULT_DRAWING_COLOR, lineWidth: 2, lineStyle: 'solid' };
}

/** A neutral default text block (used when a drawing first gains text). */
export function defaultText(value = ''): DrawingText {
    return { value, size: 'normal', hAlign: 'left', vAlign: 'top' };
}
