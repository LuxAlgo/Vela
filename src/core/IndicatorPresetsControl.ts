import type { IndicatorHandle } from './IndicatorHandle';
import type { IndicatorPreset, IndicatorPresetStore, IndicatorPresetValues, IndicatorPresetsState } from './indicator-presets';
import type { InputValue } from './model/inputs';

/**
 * The chart's saved indicator settings (`chart.indicatorPresets`): named templates per
 * indicator, and the settings a freshly added copy starts from — what the settings dialog's
 * Templates menu reads and writes. Indicators are identified by {@link keyOf}.
 *
 * The chart keeps these in memory only: persist {@link get} on `indicator:presets` and hand
 * it back with {@link set} (a `VelaWorkspace` does both, in its state document). A default
 * applies when a host adds an indicator with `presetDefault: true`.
 */
export class IndicatorPresetsControl {
    constructor(
        private readonly store: IndicatorPresetStore,
        private readonly keyFor: (id: string) => string | null,
        private readonly handleOf: (id: string) => IndicatorHandle | undefined,
    ) {}

    /** Everything saved, by indicator key (plain JSON — persist it as is). */
    get(): IndicatorPresetsState {
        return this.store.get();
    }

    /** Replace everything saved (restoring persisted settings). Malformed entries are dropped;
     *  an unchanged set emits nothing. */
    set(state: unknown): this {
        this.store.replace(state);
        return this;
    }

    /** The key an indicator's settings are filed under: `native:<type>`, or
     *  `script:<language>:<declared title>`. Null for an unknown id, or a script still loading. */
    keyOf(indicator: string | IndicatorHandle): string | null {
        return this.keyFor(typeof indicator === 'string' ? indicator : indicator.id);
    }

    /** An indicator's templates, in the order they were first saved. */
    templates(key: string): IndicatorPreset[] {
        return this.store.templates(key);
    }

    /** The settings a freshly added copy starts from; null when the indicator has none. */
    defaultOf(key: string): IndicatorPresetValues | null {
        return this.store.defaultOf(key);
    }

    /** Save settings as a named template (a same-named one, in any case, is replaced). */
    saveTemplate(key: string, name: string, values: IndicatorPresetValues): this {
        this.store.saveTemplate(key, name, values);
        return this;
    }

    /** Delete a template by name. */
    removeTemplate(key: string, name: string): this {
        this.store.removeTemplate(key, name);
        return this;
    }

    /** Set the settings a freshly added copy starts from; null goes back to the indicator's own. */
    setDefault(key: string, values: IndicatorPresetValues | null): this {
        this.store.setDefault(key, values);
        return this;
    }

    /** An indicator's current settings, ready to save: every input and prop it declares.
     *  Null for an unknown id. */
    capture(id: string): IndicatorPresetValues | null {
        const h = this.handleOf(id);
        if (!h) return null;
        return captureValues(h.inputs.map((i) => i.key), h.inputValues(), h.props.map((p) => p.key), h.propValues());
    }
}

/** Settings worth saving: the values of the declared inputs and props (other keys a host
 *  passed, such as an input addressed by its title, are left out). */
export function captureValues(
    inputKeys: readonly string[],
    inputs: Record<string, InputValue>,
    propKeys: readonly string[],
    props: Record<string, InputValue>,
): IndicatorPresetValues {
    const out: IndicatorPresetValues = { inputs: {} };
    for (const k of inputKeys) if (inputs[k] !== undefined) out.inputs[k] = inputs[k];
    const kept: Record<string, InputValue> = {};
    for (const k of propKeys) if (props[k] !== undefined) kept[k] = props[k];
    if (Object.keys(kept).length > 0) out.props = kept;
    return out;
}
