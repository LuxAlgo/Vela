import type { IndicatorModel } from '../model/indicator';
import type { InputSchema, InputValue } from '../model/inputs';
import type { CodeUpdateResult } from '../IndicatorHandle';
import type { PreparedScript, ScriptingEngine, ExecutionSession } from '../ports/ScriptingEngine';
import type { IndicatorRenderHandle } from '../ports/IChartRenderer';
import type { AddIndicatorOptions } from '../options';
import type { ScriptRunCause } from '../script-run';
import type { NativeIndicator, NativeIndicatorDescriptor } from '../native-indicators/NativeIndicator';

/** Everything `updateCode` swaps — what a failed update restores. */
export interface CodeSnapshot {
    source: string;
    engine?: ScriptingEngine;
    prepared?: PreparedScript;
    inputValues: Record<string, InputValue>;
    propValues: Record<string, InputValue>;
    inputs: InputSchema[];
    props: InputSchema[];
}

/** Per-indicator instance state held by the orchestrator. */
export interface IndicatorRecord {
    id: string;
    title: string;
    source: string;
    /**
     * Present for a NATIVE (core-computed) indicator — its type, the running instance, and the
     * descriptor (metadata + capability). Absent ⇒ an ordinary Pine indicator (driven via `engine`/
     * `prepared`/`session`). The two paths share the registry, handle, legend, and lifecycle events.
     * `stale` marks an instance re-created for a NEW market while the indicator was hidden —
     * showing it must START the fresh instance instead of resuming the old market's compute.
     * `revokeContext` kills the running instance's context once it is stopped.
     * `heldForHistory` marks a `waitsForHistory` instance whose start is deferred until the
     * chart's history completes (its legend row is a loading placeholder meanwhile).
     */
    native?: {
        type: string;
        instance: NativeIndicator;
        descriptor: NativeIndicatorDescriptor;
        stale?: boolean;
        started?: boolean;
        heldForHistory?: boolean;
        revokeContext?: () => void;
    };
    /** Routing/inputs options from addIndicator (used to re-route on a fresh first model). */
    options?: AddIndicatorOptions;
    /** The engine selected for this indicator's language. */
    engine?: ScriptingEngine;
    prepared?: PreparedScript;
    model?: IndicatorModel;
    renderHandle?: IndicatorRenderHandle;
    /** Last replacement requested before the script declared its input schema. */
    pendingInputs?: Record<string, InputValue>;
    inputValues: Record<string, InputValue>;
    /** Declaration-prop values (effective defaults merged with user/add-time overrides).
     *  Stays empty for engines without props support and for natives. */
    propValues: Record<string, InputValue>;
    /**
     * A source handed to `updateCode` that is still being prepared. The latest call wins:
     * a prepare that resolves for any other source is discarded, so two quick edits never
     * race the older one onto the chart.
     */
    pendingSource?: string;
    /**
     * Callers of `updateCode` awaiting the current chain of edits. One list on purpose:
     * the latest edit's outcome settles every call it superseded.
     */
    codeWaiters?: Array<(result: CodeUpdateResult) => void>;
    /**
     * A swapped-in source whose first run has not landed yet, with the state a failure
     * puts back — the last code KNOWN to run, kept across superseding edits.
     */
    codeTrial?: { previous: CodeSnapshot };
    /** The live execution session (static or streaming) — poked on input/viewport/bar changes. */
    session?: ExecutionSession;
    /** A stopped execution cannot emit new models. Its accepted runs can still resolve
     *  while hidden, until a fresh execution supersedes it. */
    execution?: { stopped: boolean };
    /**
     * What the NEXT emitted model should be attributed to on `script:run`. Set by whoever
     * pokes the session (a bar change, an input edit, a viewport move, a market switch);
     * a model that arrives with none was produced by the session's own first execution.
     * Attribution is by last poke — the pokes are what make a model arrive at all.
     */
    pendingCause?: ScriptRunCause;
    /**
     * Set when the next emitted model should structurally remount (after an input
     * change) rather than value-patch (live tick / viewport re-run). Consumed by
     * the model handler.
     */
    pendingStructural?: boolean;
    /**
     * Hidden via `handle.setVisible(false)` / the legend eye. A hidden indicator has its
     * session torn down (no `session`) and its visuals dropped — it consumes no resources
     * until shown again, which re-executes it.
     */
    hidden?: boolean;
    /**
     * A compute is in flight and the mounted visuals are a placeholder (or stale): the
     * legend row shows a loading spinner, and `inspect()` skips the record. Cleared by
     * the next emitted model (or a failure).
     */
    loading?: boolean;
    /** `indicator:added` + the handle's `ready` have fired (they fire once, on the first COMPUTED model). */
    announced?: boolean;
    /**
     * The user explicitly placed this indicator in a pane (via `moveIndicator` / `handle.moveTo`).
     * Once locked, recomputes (live ticks, input changes) must keep the chosen `paneId` and
     * `ownScale` instead of re-deriving them from the freshly emitted model's routing.
     */
    paneLocked?: boolean;
}

export class IndicatorRegistry {
    private readonly records = new Map<string, IndicatorRecord>();
    private counter = 0;

    /**
     * Mint a unique per-instance id. Host-supplied ids share the namespace, so a minted
     * id skips anything already recorded — and anything `taken` reports live elsewhere
     * (a handle the orchestrator holds outside the records, e.g. a fail-soft native).
     */
    nextId(prefix = 'ind', taken: (id: string) => boolean = () => false): string {
        let id: string;
        do {
            this.counter += 1;
            id = `${prefix}-${this.counter}`;
        } while (this.records.has(id) || taken(id));
        return id;
    }

    add(record: IndicatorRecord): void {
        this.records.set(record.id, record);
    }

    get(id: string): IndicatorRecord | undefined {
        return this.records.get(id);
    }

    remove(id: string): IndicatorRecord | undefined {
        const record = this.records.get(id);
        this.records.delete(id);
        return record;
    }

    all(): IndicatorRecord[] {
        return [...this.records.values()];
    }
}
