// The widget's indicator configuration — a JSON manifest passed at init, either inline or
// as a URL returning the same JSON (the OS config seam for script libraries).
//
// Manifest shape (array or {indicators: [...]} wrapper):
//   [{ "name": "EMA 20", "script": "...pine source...", "language": "pine",
//      "enabled": true }, ...]
// An entry may carry `"url"` instead of `"script"` — the sources are fetched (in parallel) when the manifest resolves.
import type { InputValue } from '../core/model/inputs';

export interface IndicatorManifestEntry {
    name: string;
    /** Inline script source (one of script/url required). */
    script?: string;
    /** Fetch the source from here instead (resolved relative to the manifest URL). */
    url?: string;
    /** Engine language (default: the chart's default engine). */
    language?: string;
    /** Add to the chart at startup (default true). Disabled entries only appear in pickers. */
    enabled?: boolean;
    /** Picker grouping (default 'Indicators'). */
    category?: string;
}

export type IndicatorManifest = IndicatorManifestEntry[] | { indicators: IndicatorManifestEntry[] };

/** A manifest entry with its source resolved and ready for `chart.addIndicator`. */
export interface ResolvedIndicator {
    name: string;
    script: string;
    language?: string;
    enabled: boolean;
    category?: string;
}

function entriesOf(manifest: IndicatorManifest): IndicatorManifestEntry[] {
    return Array.isArray(manifest) ? manifest : manifest.indicators;
}

/** An async manifest source — called once at resolution time. The escape hatch for
 *  manifests that a URL can't express: a filesystem read, an authenticated API, a
 *  bundler dynamic import. A rejection behaves like a failing manifest URL. */
export type IndicatorLoader = () => Promise<IndicatorManifest>;

/** Load the indicator list: a manifest object, a URL string returning the manifest JSON,
 *  or an async loader function returning the manifest. Entries with `url` sources are
 *  fetched here too (relative to the manifest URL when there is one). Entries that fail
 *  to resolve are dropped with a console warning — one broken script must not take the
 *  chart down. */
export async function resolveIndicators(
    config: string | IndicatorManifest | IndicatorLoader,
    fetchImpl: typeof fetch = fetch,
): Promise<ResolvedIndicator[]> {
    let manifest: IndicatorManifest;
    let baseUrl: string | undefined;
    if (typeof config === 'function') {
        manifest = await config();
    } else if (typeof config === 'string') {
        baseUrl = config;
        const res = await fetchImpl(config);
        if (!res.ok) throw new Error(`indicator manifest ${config}: HTTP ${res.status}`);
        manifest = (await res.json()) as IndicatorManifest;
    } else {
        manifest = config;
    }

    // Every `url` source is fetched at once, so one slow script holds neither the others nor
    // the enabled entries each chart is waiting to add; the list keeps the manifest's order.
    const resolved = await Promise.all(
        entriesOf(manifest).map(async (entry): Promise<ResolvedIndicator | null> => {
            try {
                let script = entry.script;
                if (script === undefined && entry.url !== undefined) {
                    let url = entry.url;
                    try {
                        // Relative to the manifest URL (itself relative to the page, if any).
                        const base = typeof location !== 'undefined' ? new URL(baseUrl ?? '.', location.href) : new URL(baseUrl ?? '');
                        url = new URL(entry.url, base).href;
                    } catch {
                        /* absolute or bare-path url — fetch it as written */
                    }
                    const res = await fetchImpl(url);
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    script = await res.text();
                }
                if (script === undefined) throw new Error('entry has neither script nor url');
                return { name: entry.name, script, language: entry.language, enabled: entry.enabled !== false, category: entry.category };
            } catch (err) {
                console.warn(`[vela] indicator "${entry.name}" skipped:`, err);
                return null;
            }
        }),
    );
    return resolved.filter((r): r is ResolvedIndicator => r !== null);
}

/**
 * One persisted manifest-instance entry: the bare NAME when every value sits on its
 * declaration default, else the name plus the DELTAS (see `inputDeltas`) — a default
 * that later changes in the script must never stay frozen in saved documents.
 */
export type LedgerManifestEntry = string | { name: string; inputs?: Record<string, InputValue>; props?: Record<string, InputValue>; hidden?: boolean };

/** The entry's manifest NAME, whichever shape it travels as. */
export const ledgerEntryName = (e: LedgerManifestEntry): string => (typeof e === 'string' ? e : e.name);

/**
 * One persisted native-indicator entry: the bare TYPE when every input sits on its
 * declaration default and the indicator is visible, else the type plus the input
 * DELTAS and/or the `hidden` flag — same rule as {@link LedgerManifestEntry}, so
 * native settings and visibility survive a state round-trip too.
 */
export type LedgerNativeEntry = string | { type: string; inputs?: Record<string, InputValue>; hidden?: boolean; /** Its place in the pane's stacking, beside the candles' (`stacking.candles` of the renderer config). */ z?: number };

/** The entry's native TYPE, whichever shape it travels as. */
export const ledgerNativeType = (e: LedgerNativeEntry): string => (typeof e === 'string' ? e : e.type);

/** Everything {@link indicatorLedger} needs to decide what a state snapshot reports. */
export interface LedgerInputs {
    /** Native entries present on the chart RIGHT NOW (live handles: type + input
     *  deltas + hidden, falling back to bare types from the sync registry). */
    present: readonly LedgerNativeEntry[];
    /** The live manifest instances (the shell's own synchronous array), values included. */
    instanceEntries: readonly LedgerManifestEntry[];
    /** A restored ledger's manifest half, until it materializes (null once consumed). */
    pendingManifest: readonly LedgerManifestEntry[] | null;
    /**
     * The manifest can no longer change the instance set — it resolved, or the shell was
     * built without an `indicators` option so nothing will ever resolve. Until then the
     * pending names are reported as-is: an early save must not wipe a restored ledger
     * the shell simply hasn't materialized yet.
     */
    manifestSettled: boolean;
    /**
     * The volume auto-add is still owed: before the first `load:end` while the intent —
     * restored ledger, else the `volume` option — says volume, or after it while the chart
     * waits for the symbol's facts to decide the add. The registry cannot show it yet;
     * without this, an early save would write `natives: []` and the reload would read it as
     * a deliberate opt-out, silencing volume forever.
     */
    volumePending: boolean;
}

/**
 * The indicator ledger a state snapshot persists — PURE. The one rule: a LIVE (possibly
 * empty) set is the truth once its source settled; fallbacks cover ONLY the boot window
 * before a restored ledger materializes. "Empty because the user removed everything" must
 * never be repainted as "empty because nothing loaded yet" — that resurrection was the
 * bug this helper exists to pin down.
 */
export function indicatorLedger(i: LedgerInputs): { manifest: LedgerManifestEntry[]; natives: LedgerNativeEntry[] } {
    const natives = [...i.present];
    if (i.volumePending && !natives.some((e) => ledgerNativeType(e) === 'volume')) natives.push('volume');
    return {
        manifest: i.manifestSettled ? [...i.instanceEntries] : [...(i.pendingManifest ?? i.instanceEntries)],
        natives,
    };
}
