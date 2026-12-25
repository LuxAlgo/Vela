import { joinMultiValue, parseMultiValue, type InputSchema, type InputValue } from './model/inputs';

/**
 * Saved settings for indicators: named templates per indicator, and the settings a freshly
 * added copy of that indicator starts from (its "default"). Plain JSON — persist it as is.
 *
 * Settings are filed under an indicator KEY: `native:<type>` for a native indicator, and
 * `script:<language>:<title>` for a script (the title it declares), so a script's templates
 * follow it to every chart and survive edits to its code.
 */

/** One indicator's settings: every input's value, and the declaration props that differ
 *  from the script's own. */
export interface IndicatorPresetValues {
    inputs: Record<string, InputValue>;
    props?: Record<string, InputValue>;
}

/** Settings saved under a name (a "template"). */
export interface IndicatorPreset extends IndicatorPresetValues {
    /** The template's name: its identity among the indicator's templates (case-insensitive). */
    name: string;
}

/** What is saved for one indicator. */
export interface IndicatorPresetEntry {
    templates?: IndicatorPreset[];
    /** The settings a freshly added copy starts from. Absent ⇒ the indicator's own. */
    default?: IndicatorPresetValues;
}

/** Everything saved, by indicator key. */
export type IndicatorPresetsState = Record<string, IndicatorPresetEntry>;

/** Longest template name kept (a label, not a note). */
export const PRESET_NAME_MAX = 60;
/** Most templates kept per indicator. */
const TEMPLATES_MAX = 200;

/** The key a native indicator's settings are filed under. */
export function nativePresetKey(type: string): string {
    return `native:${type}`;
}

/** The key a script's settings are filed under: its language and the title it declares. */
export function scriptPresetKey(language: string, title: string): string | null {
    const t = title.trim();
    return t ? `script:${language}:${t}` : null;
}

const isValue = (v: unknown): v is InputValue => typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));

function sanitizeBag(raw: unknown): Record<string, InputValue> | null {
    if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out: Record<string, InputValue> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (k && isValue(v)) out[k] = v;
    return out;
}

/** Coerce untrusted settings; null when there are none worth keeping. */
export function sanitizePresetValues(raw: unknown): IndicatorPresetValues | null {
    if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const r = raw as Record<string, unknown>;
    const inputs = sanitizeBag(r.inputs) ?? {};
    const props = sanitizeBag(r.props);
    const out: IndicatorPresetValues = { inputs };
    if (props && Object.keys(props).length > 0) out.props = props;
    return Object.keys(inputs).length > 0 || out.props ? out : null;
}

/** Trim a template name to what is kept; '' when nothing is left. */
export function presetName(raw: unknown): string {
    return typeof raw === 'string' ? raw.trim().slice(0, PRESET_NAME_MAX) : '';
}

const sameName = (a: string, b: string): boolean => a.toLocaleLowerCase() === b.toLocaleLowerCase();

function sanitizeTemplates(raw: unknown): IndicatorPreset[] {
    if (!Array.isArray(raw)) return [];
    const out: IndicatorPreset[] = [];
    for (const entry of raw) {
        if (entry == null || typeof entry !== 'object') continue;
        const name = presetName((entry as Record<string, unknown>).name);
        const values = sanitizePresetValues(entry);
        if (!name || !values) continue;
        // A later same-named entry replaces an earlier one, in the earlier one's place.
        const at = out.findIndex((t) => sameName(t.name, name));
        if (at >= 0) out[at] = { name, ...values };
        else out.push({ name, ...values });
    }
    return out.slice(0, TEMPLATES_MAX);
}

/** Coerce an untrusted document into saved settings: bad keys, entries and values are dropped. */
export function sanitizeIndicatorPresets(raw: unknown): IndicatorPresetsState {
    if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: IndicatorPresetsState = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        if (!key || value == null || typeof value !== 'object') continue;
        const v = value as Record<string, unknown>;
        const entry: IndicatorPresetEntry = {};
        const templates = sanitizeTemplates(v.templates);
        if (templates.length > 0) entry.templates = templates;
        const def = sanitizePresetValues(v.default);
        if (def) entry.default = def;
        if (entry.templates || entry.default) out[key] = entry;
    }
    return out;
}

/** Equal settings, written in any order. */
export function samePresetValues(a: IndicatorPresetValues | null | undefined, b: IndicatorPresetValues | null | undefined): boolean {
    if (!a || !b) return a === b;
    const same = (x: Record<string, InputValue> = {}, y: Record<string, InputValue> = {}): boolean => {
        const kx = Object.keys(x);
        return kx.length === Object.keys(y).length && kx.every((k) => Object.is(x[k], y[k]));
    };
    return same(a.inputs, b.inputs) && same(a.props, b.props);
}

function presetValue(inp: InputSchema, value: InputValue | undefined): InputValue | undefined {
    if (!isValue(value) || typeof value !== typeof inp.defval) return undefined;
    if (typeof value === 'number') {
        if (inp.type === 'int' && !Number.isInteger(value)) return undefined;
        if (inp.min != null && value < inp.min) return undefined;
        if (inp.max != null && value > inp.max) return undefined;
    }
    if (inp.options?.length) {
        if (inp.multiple && inp.type === 'string') return joinMultiValue(inp, parseMultiValue(inp, value));
        if (!inp.options.some((option) => String(option) === String(value))) return undefined;
    }
    return value;
}

/** A script edit can change the schema. Fall back to the current default for missing or incompatible values. */
export function presetValuesFor(
    schema: readonly InputSchema[],
    saved: Record<string, InputValue> | undefined,
    fallback: (inp: InputSchema) => InputValue = (inp) => inp.defval,
): Record<string, InputValue> {
    const out: Record<string, InputValue> = {};
    for (const inp of schema) {
        out[inp.key] = presetValue(inp, saved?.[inp.key]) ?? fallback(inp);
    }
    return out;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/**
 * The chart's saved indicator settings. Every change calls `onChange` with the indicator's
 * key; {@link replace} reports every key it changed.
 */
export class IndicatorPresetStore {
    private state: IndicatorPresetsState = {};

    constructor(private readonly onChange: (key: string) => void) {}

    /** Everything saved (a copy). */
    get(): IndicatorPresetsState {
        return clone(this.state);
    }

    /** Replace everything saved (restoring persisted settings). Malformed entries are dropped;
     *  an unchanged set is a no-op and reports nothing. */
    replace(raw: unknown): void {
        const next = sanitizeIndicatorPresets(raw);
        const changed = [...new Set([...Object.keys(this.state), ...Object.keys(next)])].filter(
            (k) => JSON.stringify(this.state[k] ?? null) !== JSON.stringify(next[k] ?? null),
        );
        if (changed.length === 0) return;
        this.state = next;
        for (const key of changed) this.onChange(key);
    }

    /** An indicator's templates, in the order they were first saved. */
    templates(key: string): IndicatorPreset[] {
        return clone(this.state[key]?.templates ?? []);
    }

    /** The settings a freshly added copy of the indicator starts from; null when it has none. */
    defaultOf(key: string): IndicatorPresetValues | null {
        const d = this.state[key]?.default;
        return d ? clone(d) : null;
    }

    /** Save settings under a name. A template with the same name (any case) is replaced in its
     *  place, taking the new spelling; otherwise the template is added at the end. */
    saveTemplate(key: string, name: string, values: IndicatorPresetValues): void {
        const n = presetName(name);
        const v = sanitizePresetValues(values) ?? { inputs: {} };
        if (!key || !n) return;
        const list = this.state[key]?.templates ?? [];
        const at = list.findIndex((t) => sameName(t.name, n));
        const next = at >= 0 ? list.map((t, i) => (i === at ? { name: n, ...v } : t)) : [...list, { name: n, ...v }];
        this.write(key, { templates: next.slice(0, TEMPLATES_MAX) });
    }

    /** Delete a template by name (any case). */
    removeTemplate(key: string, name: string): void {
        const list = this.state[key]?.templates ?? [];
        const rest = list.filter((t) => !sameName(t.name, name));
        if (rest.length === list.length) return;
        this.write(key, { templates: rest });
    }

    /** Set (or with null, clear) the settings a freshly added copy starts from. */
    setDefault(key: string, values: IndicatorPresetValues | null): void {
        if (!key) return;
        const v = values ? sanitizePresetValues(values) ?? { inputs: {} } : null;
        if (samePresetValues(this.state[key]?.default ?? null, v)) return;
        this.write(key, { default: v });
    }

    private write(key: string, patch: { templates?: IndicatorPreset[]; default?: IndicatorPresetValues | null }): void {
        const entry: IndicatorPresetEntry = { ...this.state[key] };
        if (patch.templates) {
            if (patch.templates.length > 0) entry.templates = clone(patch.templates);
            else delete entry.templates;
        }
        if (patch.default !== undefined) {
            if (patch.default) entry.default = clone(patch.default);
            else delete entry.default;
        }
        const next = { ...this.state };
        if (entry.templates || entry.default) next[key] = entry;
        else delete next[key];
        this.state = next;
        this.onChange(key);
    }
}

/** What the settings dialog's Templates menu reads and writes (the chart's
 *  `indicatorPresets` control is one). */
export interface IndicatorPresetsUi {
    keyOf(id: string): string | null;
    templates(key: string): IndicatorPreset[];
    defaultOf(key: string): IndicatorPresetValues | null;
    saveTemplate(key: string, name: string, values: IndicatorPresetValues): unknown;
    removeTemplate(key: string, name: string): unknown;
    setDefault(key: string, values: IndicatorPresetValues | null): unknown;
}
