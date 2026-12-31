import type { CodeUpdateResult, IndicatorHandle, IndicatorEventMap } from '../IndicatorHandle';
import type { InputSchema, InputValue } from '../model/inputs';
import type { ContextSelect, EngineContextSnapshot } from '../ports/ScriptingEngine';
import type { MoveTarget } from '../options';
import { TypedEventBus } from '../events/EventBus';

/** Callback surface the handle uses to drive the orchestrator. */
export interface IndicatorController {
    getIndicatorContext(id: string, select?: ContextSelect): Promise<EngineContextSnapshot | null>;
    applyInputs(id: string, values: Record<string, InputValue>): void;
    replaceInputs(handle: IndicatorHandleImpl, values: Record<string, InputValue>): void;
    inputValuesOf(id: string): Record<string, InputValue>;
    propValuesOf(id: string): Record<string, InputValue>;
    applyProps(id: string, values: Record<string, InputValue>): void;
    updateCode(id: string, source: string): Promise<CodeUpdateResult>;
    removeIndicator(id: string): void;
    setVisible(id: string, visible: boolean): void;
    setLegendValuesVisible(handle: IndicatorHandleImpl, visible: boolean | null): void;
    moveIndicator(id: string, target: MoveTarget): void;
}

/** Concrete `IndicatorHandle` returned by `addIndicator`. */
export class IndicatorHandleImpl implements IndicatorHandle {
    readonly id: string;
    title: string;
    /** The script source (see {@link IndicatorHandle.source}); undefined for natives.
     *  Revised by the orchestrator when {@link updateCode} lands (never before). */
    source?: string;
    /** The native type (see {@link IndicatorHandle.nativeType}); undefined for scripts. */
    readonly nativeType?: string;
    /** The resolved engine language (see {@link IndicatorHandle.language}); undefined for natives. */
    readonly language?: string;
    private schema: InputSchema[] = [];
    private propsSchema: InputSchema[] = [];
    private visibleState = true;
    private legendValuesState: boolean | null = null;
    private readonly bus = new TypedEventBus<IndicatorEventMap>();

    constructor(
        id: string,
        title: string,
        private readonly controller: IndicatorController,
        source?: string,
        nativeType?: string,
        language?: string,
    ) {
        this.id = id;
        this.title = title;
        if (source !== undefined) this.source = source;
        if (nativeType !== undefined) this.nativeType = nativeType;
        if (language !== undefined) this.language = language;
    }

    get inputs(): readonly InputSchema[] {
        return this.schema;
    }

    get props(): readonly InputSchema[] {
        return this.propsSchema;
    }

    get visible(): boolean {
        return this.visibleState;
    }

    get legendValuesVisible(): boolean | null {
        return this.legendValuesState;
    }

    setLegendValuesVisible(visible: boolean | null): void {
        this.controller.setLegendValuesVisible(this, visible);
    }

    inputValues(): Record<string, InputValue> {
        return this.controller.inputValuesOf(this.id);
    }

    propValues(): Record<string, InputValue> {
        return this.controller.propValuesOf(this.id);
    }

    setInput(key: string, value: InputValue): void {
        this.controller.applyInputs(this.id, { [key]: value });
    }

    setInputs(values: Record<string, InputValue>): void {
        this.controller.applyInputs(this.id, values);
    }

    replaceInputs(values: Record<string, InputValue>): void {
        this.controller.replaceInputs(this, values);
    }

    setProp(key: string, value: InputValue): void {
        this.controller.applyProps(this.id, { [key]: value });
    }

    setProps(values: Record<string, InputValue>): void {
        this.controller.applyProps(this.id, values);
    }

    updateCode(source: string): Promise<CodeUpdateResult> {
        return this.controller.updateCode(this.id, source);
    }

    setVisible(visible: boolean): void {
        this.controller.setVisible(this.id, visible);
    }

    moveTo(target: MoveTarget): void {
        this.controller.moveIndicator(this.id, target);
    }

    on<K extends keyof IndicatorEventMap>(event: K, handler: (payload: IndicatorEventMap[K]) => void): () => void {
        return this.bus.on(event, handler);
    }

    context(select?: ContextSelect): Promise<EngineContextSnapshot | null> {
        return this.controller.getIndicatorContext(this.id, select);
    }

    remove(): void {
        this.controller.removeIndicator(this.id);
    }

    // ── internal (used by the orchestrator) ──────────────────────
    setSchema(schema: InputSchema[]): void {
        this.schema = schema;
    }

    setPropsSchema(schema: InputSchema[]): void {
        this.propsSchema = schema;
    }

    /** Sync the public `source` once a code update has been prepared and taken over. */
    setSource(source: string): void {
        this.source = source;
    }

    /** Sync the public `visible` getter when the orchestrator changes visibility (API or legend eye). */
    setVisibleState(visible: boolean): void {
        this.visibleState = visible;
    }

    setLegendValuesState(visible: boolean | null): void {
        this.legendValuesState = visible;
    }

    emit<K extends keyof IndicatorEventMap>(event: K, payload: IndicatorEventMap[K]): void {
        this.bus.emit(event, payload);
    }
}
