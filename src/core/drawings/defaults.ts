import type { MessageLike } from '../i18n/types';
import type { Drawing } from './Drawing';
import type { DrawingStyle, DrawingText } from './style';
import { defaultText } from './style';
import { clonePlain } from './document';

/**
 * A tool's remembered settings — what the next drawing of that type starts from. Captured
 * from the last drawing of the type the user styled: its style, its text styling (never the
 * words themselves) and its per-type settings (`props`: fib levels, position sizing, profile
 * rows…). Geometry, lock, visibility and depth are per-drawing and never carried over.
 *
 * A saved style ({@link DrawingToolTemplate}) uses the same shape and also keeps the words
 * (`text.value`): a style saved from a labelled drawing puts its label on the drawing it is
 * applied to.
 */
export interface DrawingToolDefaults {
    style?: Partial<DrawingStyle>;
    /** Text styling. `value` (the words) is only ever set in a saved style. */
    text?: Partial<DrawingText>;
    props?: Record<string, unknown>;
}

// Hosts can attach a label or an owner to one drawing's text. Only presentation
// travels to another drawing, including through settings saved by older versions.
const TEXT_STYLE_KEYS = ['color', 'size', 'hAlign', 'vAlign', 'bold', 'italic', 'place', 'side'] as const satisfies readonly (keyof Omit<DrawingText, 'value'>)[];

function textStyle(text: Partial<DrawingText>): Partial<DrawingText> {
    const style: Record<string, unknown> = {};
    for (const key of TEXT_STYLE_KEYS) {
        if (text[key] !== undefined) style[key] = text[key];
    }
    return style;
}

/** The settings a drawing would hand to the next one of its type. */
export function captureToolDefaults(d: Drawing): DrawingToolDefaults {
    const out: DrawingToolDefaults = { style: { ...d.style } };
    if (d.text) out.text = textStyle(d.text);
    const props = d.serialize().props;
    if (props !== undefined) out.props = clonePlain(props);
    return out;
}

/** The settings a drawing is saved with as a named style: what it would hand to the next
 *  drawing of its type, plus its words when it has any. */
export function captureToolTemplate(d: Drawing): DrawingToolDefaults {
    const out = captureToolDefaults(d);
    const words = d.text?.value;
    if (out.text && hasWords(words)) out.text.value = words;
    return out;
}

/** Whether a label holds anything to show (whitespace alone is no label). */
function hasWords(value: unknown): value is string {
    return typeof value === 'string' && value.trim() !== '';
}

/** Start `d` from a tool's remembered settings or a saved style. Its geometry is kept, and so
 *  is its typed text unless the settings carry words of their own (a saved style's label). */
export function applyToolDefaults(d: Drawing, defaults: DrawingToolDefaults | undefined): void {
    if (!defaults) return;
    if (defaults.style) d.style = { ...d.style, ...defaults.style };
    if (defaults.text) {
        const value = hasWords(defaults.text.value) ? defaults.text.value : (d.text?.value ?? '');
        d.text = { ...(d.text ?? defaultText()), ...textStyle(defaults.text), value };
    }
    if (defaults.props) d.applyProps(clonePlain(defaults.props));
}

/** Whether two remembered settings are the same (cheap: both are plain JSON). */
export function sameToolDefaults(a: DrawingToolDefaults | undefined, b: DrawingToolDefaults | undefined): boolean {
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/** Coerce an untrusted value (a persisted document) into remembered settings, or null. Only the
 *  object shapes are checked here: each drawing type validates its own props when it reads them,
 *  the same lenient contract `fromJSON` keeps. The words (`text.value`) are dropped unless
 *  `keepWords` (a saved style keeps its label; a tool's remembered settings never hold one). */
export function sanitizeToolDefaults(raw: unknown, keepWords = false): DrawingToolDefaults | null {
    if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const r = raw as Record<string, unknown>;
    const obj = (v: unknown): Record<string, unknown> | undefined => (v != null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
    const out: DrawingToolDefaults = {};
    const style = obj(r.style);
    if (style) out.style = style as Partial<DrawingStyle>;
    const text = obj(r.text);
    if (text) {
        out.text = textStyle(text);
        if (keepWords && hasWords(text.value)) out.text.value = text.value;
    }
    const props = obj(r.props);
    if (props) out.props = props;
    return out.style || out.text || out.props ? out : null;
}

/** A named, saved look for one tool (a "style"): applied, it sets the same settings a
 *  remembered default does — style, text styling and per-type settings — plus the words of
 *  the drawing it was saved from, when it had any. */
export interface DrawingToolTemplate {
    /** The style's name: its identity among the tool's styles. */
    name: string;
    /** What a built-in style's name reads as in the chart's language. Absent ⇒ {@link name}. */
    label?: MessageLike;
    settings: DrawingToolDefaults;
}

/** Longest template name kept (a label, not a note). */
const TEMPLATE_NAME_MAX = 60;

/** Coerce an untrusted list into templates: named, de-duplicated by name (last wins, in
 *  first-seen position), with valid settings. */
export function sanitizeToolTemplates(raw: unknown): DrawingToolTemplate[] {
    if (!Array.isArray(raw)) return [];
    const byName = new Map<string, DrawingToolTemplate>();
    for (const entry of raw) {
        if (entry == null || typeof entry !== 'object') continue;
        const e = entry as Record<string, unknown>;
        const name = typeof e.name === 'string' ? e.name.trim().slice(0, TEMPLATE_NAME_MAX) : '';
        const settings = sanitizeToolDefaults(e.settings, true);
        if (name && settings) byName.set(name, { name, settings });
    }
    return [...byName.values()];
}
