// The ONE serializable shell-state document, shared by BOTH shells: `vela/workspace`
// persists a multi-cell document; `vela/widget` persists the SAME document with a
// single `c1` cell (`layout: '1'`). One format means one mental model, one codec, and
// state that moves freely between shells (a saved widget chart drops into a workspace
// slot as-is). This module is NEUTRAL — it imports from neither shell; both re-export
// it (`vela/widget` and `vela/workspace` expose the same names).
//
// Design intent: the state SURFACE is the product (`getState()` / `applyState()` /
// the `state:changed` notification); persistence is just an adapter driven through
// the storage seam. Nothing here touches the URL — hosts wanting shareable links
// compose them from `getState()` themselves.

import { sanitizeToolDefaults, sanitizeToolTemplates } from '../core/drawings/defaults';
import { sanitizeIndicatorPresets, type IndicatorPresetsState } from '../core/indicator-presets';

/** The linkable dimensions. `crosshair` mirrors the pointer time onto same-group
 *  cells as GHOST crosshairs (renderers without the optional `setExternalCrosshair`
 *  seam simply never display one). `drawings` copies each NEWLY CREATED drawing onto
 *  same-group cells and keeps the set linked: edits and removals of any member
 *  follow. Link membership is session-scoped and survives a toggle-off (re-enabling
 *  resumes edit/delete for drawings paired earlier; drawings created while off stay
 *  independent). After a reload, every drawing is unpaired again. `style` mirrors
 *  the chart's presentation settings — the Canvas and Scales-and-lines slice of the
 *  renderer config plus the status-line display prefs — onto same-group cells. */
export type SyncKind = 'viewport' | 'symbol' | 'timeframe' | 'crosshair' | 'drawings' | 'style';

/** Every linkable dimension — the one list the codec and both shells iterate. */
export const SYNC_KINDS = ['viewport', 'symbol', 'timeframe', 'crosshair', 'drawings', 'style'] as const;

/**
 * One link's configuration: `false`/absent = off; `true` = ALL cells linked (one
 * implicit group); a record maps cell id → group name, and only cells sharing a group
 * follow each other (a cell absent from the record is unlinked).
 */
export type SyncSetting = boolean | Readonly<Record<string, string>>;

export interface SyncOptions {
    viewport?: SyncSetting;
    symbol?: SyncSetting;
    timeframe?: SyncSetting;
    crosshair?: SyncSetting;
    drawings?: SyncSetting;
    style?: SyncSetting;
}

/** Splitter track weights along each grid axis. */
export interface TrackSizes {
    cols?: number[];
    rows?: number[];
}

/**
 * The docked side panels — a SHELL-level pref (one dock serves every cell of a workspace).
 * `open` is the single panel showing (the dock is exclusive); `widths` holds only the columns
 * the user actually resized, by panel id, so a panel's declared width stays in charge until
 * then; `pinned` lists the floating (overlay) panels the user pinned as columns. Absent
 * altogether in documents written before the dock existed.
 */
export interface PanelsState {
    open?: string;
    widths?: Record<string, number>;
    pinned?: string[];
}

/**
 * The drawing tools' shared preferences — one set per shell, like the favorite stars:
 * each tool's remembered settings (what its next drawing starts from), the magnet, and
 * stay-in-drawing-mode. `defaults` maps a tool type to its settings and passes through
 * opaquely; `drawings.setToolDefaults` validates each entry at restore time.
 */
export interface DrawingToolsState {
    defaults?: Record<string, unknown>;
    /** Each tool's saved looks — a list of `{ name, settings }`, by tool type. */
    templates?: Record<string, unknown[]>;
    magnet?: 'off' | 'weak' | 'strong';
    stay?: boolean;
}

/** Per-chart (per-cell) state: the market, the display prefs, the content documents,
 *  and the indicator ledger. The widget's whole chart state is ONE of these. */
export interface CellState {
    symbol?: string;
    /** The symbol's venue. Mirrors the symbol's own `EXCHANGE:` prefix on new saves;
     *  pre-prefix documents stored it beside a BARE symbol — {@link prefixedSymbol}
     *  welds the two back into the one canonical form at restore time. */
    provider?: string;
    timeframe?: string;
    priceStyle?: string;
    bars?: number;
    /** Trading session shown (`'extended'` and `'all'` persisted; absent = regular, the default). */
    session?: string;
    /** Symbol watermark visibility — a per-chart display pref. */
    watermark?: boolean;
    /** The "Replay" line under the watermark while replaying — a per-chart display pref. */
    replayWatermark?: boolean;
    /** Indicator titles (the in-chart legend rows) visibility — a per-chart display pref. */
    indicatorTitles?: boolean;
    /** Plot values beside the legend titles visibility — a per-chart display pref. */
    indicatorValues?: boolean;
    /** The status line's segments, by part, as the settings dialog's Status line tab and
     *  the status line's right-click menu leave them — a per-chart display pref. */
    statuslineParts?: Partial<Record<'logo' | 'name' | 'market' | 'ohlc' | 'change', boolean>>;
    /** The price scale the chart was on before a comparison sharing the percent scale
     *  switched it to percent — what the axis returns to when the last such comparison
     *  leaves. Present only while one holds the axis there; a chart that was already on a
     *  percent or indexed scale never writes it, and its axis is left alone. */
    scaleBeforeCompare?: { mode: string; log: boolean };
    /** The renderer's cosmetic config document (`renderer.getConfig()`). */
    rendererConfig?: unknown;
    /** The user-drawings document (`drawings.toJSON()`). */
    drawings?: unknown;
    /** The indicator ledger: manifest entries + native entries. Either side persists
     *  the bare NAME/TYPE when every value sits on its declaration default and the
     *  indicator is visible, else the name/type plus the input(/prop) DELTAS and a
     *  `hidden` flag (defaults are never frozen into documents). */
    indicators?: { manifest: PersistedManifestEntry[]; natives: PersistedNativeEntry[] };
    /** Third-party per-chart state, by namespaced key (`'vendor.feature'`) — written and
     *  read by registered state-persistence handlers (`registerStatePersistence`, scope
     *  `'cell'`). Values are OPAQUE here: the codec preserves entries verbatim — a key
     *  whose handler is absent this session still round-trips — and each handler
     *  validates its own payload at restore. JSON-serializable values only. */
    ext?: Record<string, unknown>;
}

/** One persisted manifest-instance entry (see `CellState.indicators`). */
export type PersistedManifestEntry = string | { name: string; inputs?: Record<string, unknown>; props?: Record<string, unknown>; hidden?: boolean };

/** One persisted native-indicator entry (see `CellState.indicators`). The bare TYPE is
 *  the historical shape and still the common case; the object form carries the input
 *  DELTAS and/or the hidden flag so native settings and visibility survive a reload. */
export type PersistedNativeEntry = string | { type: string; inputs?: Record<string, unknown>; hidden?: boolean };

/** One entry of the document's `charts` array: a chart's state plus its cell IDENTITY. */
export interface ChartState extends CellState {
    /** The cell's durable identity — its declared name (`btc`), or `c<N>` for a slot no
     *  entry declared. Unique within the document; array position restores slot order. */
    id: string;
}

/** The versioned shell-state document — everything `applyState` restores. */
export interface WorkspaceState {
    version: 1;
    /** The layout id — always `'1'` for a widget. Restoring an id that is not
     *  registered keeps the current layout — register custom layouts
     *  (`registerLayout`) before applying a saved state. */
    layout: string;
    /** Splitter track weights, per layout id (workspace only). */
    trackSizes?: Record<string, TrackSizes>;
    activeCellId?: string;
    /** Sync links (workspace only). */
    sync?: SyncOptions;
    /** Shared display timezone. */
    timezone?: string;
    /** Favorite drawing-tool types — a SHARED preference (one star set per shell). */
    favorites?: string[];
    /** Favorite timeframes (the topbar's quick-switch chips) — a SHARED preference. */
    timeframeFavorites?: string[];
    /** The drawing tools' remembered settings, magnet and stay mode — a SHARED preference. */
    drawingTools?: DrawingToolsState;
    /** Saved indicator settings — templates and each indicator's default — by indicator key
     *  (`chart.indicatorPresets`). A SHARED preference. Present (even empty) on restore, it
     *  replaces the workspace's; absent, the workspace keeps what it has. */
    indicatorPresets?: IndicatorPresetsState;
    /** The docked side panels: which one is open, and the widths the user dragged. */
    panels?: PanelsState;
    /** Per-chart state, one entry per SLOT (a single `c1` entry for the widget).
     *  Ids are unique — the codec drops id-less entries and keeps the LAST duplicate. */
    charts: ChartState[];
    /** Third-party document-level state, by namespaced key (`'vendor.feature'`) — the
     *  `scope: 'global'` counterpart of {@link CellState.ext}, same opacity contract. */
    ext?: Record<string, unknown>;
}

/** Serialize a state document (the inverse of {@link decodeState}). */
/** A cell's symbol in the canonical PREFIXED form: pre-prefix documents stored the
 *  venue in `provider` beside a BARE symbol — weld the two back together on restore.
 *  A symbol that already carries a prefix wins (new saves mirror it into `provider`). */
export function prefixedSymbol(cell: Pick<CellState, 'symbol' | 'provider'> | null | undefined): string | undefined {
    if (!cell?.symbol) return undefined;
    if (cell.symbol.includes(':') || !cell.provider) return cell.symbol;
    return `${cell.provider}:${cell.symbol}`;
}

export function encodeState(state: WorkspaceState): string {
    return JSON.stringify(state);
}

/** Parse + sanitize a persisted payload. Null on anything unusable (wrong version,
 *  not JSON, not an object) — malformed FIELDS are dropped, never thrown on. */
export function decodeState(raw: string): WorkspaceState | null {
    try {
        return sanitizeState(JSON.parse(raw));
    } catch {
        return null;
    }
}

/**
 * Validate an untrusted state document field by field (the `applyState` gate). Unknown
 * or malformed fields are dropped; nested renderer-config / drawings documents pass
 * through OPAQUELY — their own consumers (`applyConfig`, `fromJSON`) validate them.
 */
export function sanitizeState(doc: unknown): WorkspaceState | null {
    if (doc == null || typeof doc !== 'object') return null;
    const d = doc as Record<string, unknown>;
    if (d.version !== 1 || typeof d.layout !== 'string') return null;
    const out: WorkspaceState = { version: 1, layout: d.layout, charts: [] };

    if (Array.isArray(d.charts)) {
        // Unique by id, LAST duplicate wins (a Map keeps the first-seen position).
        const byId = new Map<string, ChartState>();
        for (const raw of d.charts as unknown[]) {
            const id = raw != null && typeof raw === 'object' ? (raw as Record<string, unknown>).id : undefined;
            if (typeof id !== 'string' || id.length === 0) continue;
            const cell = sanitizeCell(raw);
            if (cell) byId.set(id, { id, ...cell });
        }
        out.charts = [...byId.values()];
    }
    if (typeof d.activeCellId === 'string') out.activeCellId = d.activeCellId;
    if (typeof d.timezone === 'string' && d.timezone) out.timezone = d.timezone;
    if (Array.isArray(d.favorites)) {
        const favs = d.favorites.filter((f): f is string => typeof f === 'string');
        if (favs.length > 0) out.favorites = favs;
    }
    if (Array.isArray(d.timeframeFavorites)) {
        const favs = d.timeframeFavorites.filter((f): f is string => typeof f === 'string');
        if (favs.length > 0) out.timeframeFavorites = favs;
    }
    const tools = sanitizeDrawingTools(d.drawingTools);
    if (tools) out.drawingTools = tools;
    if (d.indicatorPresets != null && typeof d.indicatorPresets === 'object' && !Array.isArray(d.indicatorPresets)) {
        out.indicatorPresets = sanitizeIndicatorPresets(d.indicatorPresets);
    }
    const sync = sanitizeSync(d.sync);
    if (sync) out.sync = sync;
    const tracks = sanitizeTrackSizes(d.trackSizes);
    if (tracks) out.trackSizes = tracks;
    const panels = sanitizePanels(d.panels);
    if (panels) out.panels = panels;
    const ext = sanitizeExt(d.ext);
    if (ext) out.ext = ext;
    return out;
}

/** The `ext` bag passes through OPAQUELY (the rendererConfig/drawings precedent): only
 *  object-ness and key shape are checked here — each entry's payload is validated by the
 *  handler that owns the key, at restore time. Entries whose handler is not registered
 *  this session survive verbatim, so a document never loses a plugin's state just
 *  because the plugin wasn't loaded when the document passed through. */
function sanitizeExt(raw: unknown): Record<string, unknown> | null {
    if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        if (key.length > 0 && value !== undefined) out[key] = value;
    }
    return Object.keys(out).length > 0 ? out : null;
}

/** The workspace also saves these settings before a chart has edited them. */
function sanitizeDrawingTools(raw: unknown): DrawingToolsState | null {
    if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const r = raw as Record<string, unknown>;
    const out: DrawingToolsState = {};
    if (r.defaults != null && typeof r.defaults === 'object' && !Array.isArray(r.defaults)) {
        const defaults: Record<string, unknown> = {};
        for (const [type, value] of Object.entries(r.defaults as Record<string, unknown>)) {
            const settings = sanitizeToolDefaults(value);
            if (type.length > 0 && settings) defaults[type] = settings;
        }
        if (Object.keys(defaults).length > 0) out.defaults = defaults;
    }
    if (r.templates != null && typeof r.templates === 'object' && !Array.isArray(r.templates)) {
        const templates: Record<string, unknown[]> = {};
        for (const [type, list] of Object.entries(r.templates as Record<string, unknown>)) {
            const styles = sanitizeToolTemplates(list);
            if (type.length > 0 && styles.length > 0) templates[type] = styles;
        }
        if (Object.keys(templates).length > 0) out.templates = templates;
    }
    if (r.magnet === 'off' || r.magnet === 'weak' || r.magnet === 'strong') out.magnet = r.magnet;
    if (typeof r.stay === 'boolean') out.stay = r.stay;
    return Object.keys(out).length > 0 ? out : null;
}

/** A retired built-in native rewritten as the study that replaced it, so a saved chart
 *  restores the same study instead of an unregistered type. The combined Linear
 *  Regression (type `linear-regression`, a Curve/Slope `mode`) became two studies. */
function successorNative(entry: PersistedNativeEntry): PersistedNativeEntry {
    const type = typeof entry === 'string' ? entry : entry.type;
    if (type !== 'linear-regression') return entry;
    const hidden = typeof entry === 'object' && entry.hidden === true;
    const { mode, lineColor, ...rest } = typeof entry === 'object' ? (entry.inputs ?? {}) : {};
    const slope = mode === 'Slope';
    const inputs: Record<string, unknown> = slope
        ? { ...rest, ...(lineColor !== undefined ? { lineColor } : {}) }
        : // Saved deltas omit the curve's 100-bar default, which the LSMA's default is not.
          { length: 100, ...rest, ...(lineColor !== undefined ? { neutralColor: lineColor } : {}) };
    const next = slope ? 'linear-regression-slope' : 'lsma';
    const hasInputs = Object.keys(inputs).length > 0;
    return hasInputs || hidden ? { type: next, ...(hasInputs ? { inputs } : {}), ...(hidden ? { hidden } : {}) } : next;
}

const STATUSLINE_PART_KEYS = ['logo', 'name', 'market', 'ohlc', 'change'] as const;

function sanitizeCell(raw: unknown): CellState | null {
    if (raw == null || typeof raw !== 'object') return null;
    const c = raw as Record<string, unknown>;
    const out: CellState = {};
    if (typeof c.symbol === 'string') out.symbol = c.symbol;
    if (typeof c.provider === 'string') out.provider = c.provider;
    if (typeof c.timeframe === 'string') out.timeframe = c.timeframe;
    if (typeof c.priceStyle === 'string') out.priceStyle = c.priceStyle;
    if (typeof c.bars === 'number' && Number.isFinite(c.bars) && c.bars > 0) out.bars = c.bars;
    if (c.session === 'regular' || c.session === 'extended' || c.session === 'all') out.session = c.session;
    if (typeof c.watermark === 'boolean') out.watermark = c.watermark;
    if (typeof c.replayWatermark === 'boolean') out.replayWatermark = c.replayWatermark;
    if (typeof c.indicatorTitles === 'boolean') out.indicatorTitles = c.indicatorTitles;
    if (typeof c.indicatorValues === 'boolean') out.indicatorValues = c.indicatorValues;
    if (c.statuslineParts != null && typeof c.statuslineParts === 'object') {
        const bag = c.statuslineParts as Record<string, unknown>;
        const parts: NonNullable<CellState['statuslineParts']> = {};
        for (const key of STATUSLINE_PART_KEYS) if (typeof bag[key] === 'boolean') parts[key] = bag[key];
        if (Object.keys(parts).length > 0) out.statuslineParts = parts;
    }
    if (c.scaleBeforeCompare != null && typeof c.scaleBeforeCompare === 'object') {
        const { mode, log } = c.scaleBeforeCompare as Record<string, unknown>;
        if (typeof mode === 'string' && mode && typeof log === 'boolean') out.scaleBeforeCompare = { mode, log };
    }
    if (c.rendererConfig != null && typeof c.rendererConfig === 'object') out.rendererConfig = c.rendererConfig;
    if (c.drawings != null && typeof c.drawings === 'object') out.drawings = c.drawings;
    const ind = c.indicators as Record<string, unknown> | undefined;
    if (ind != null && typeof ind === 'object') {
        // Bare names pass as-is; object entries keep only a string name and plain-object
        // value bags (the add path validates individual values against the schema).
        const bag = (v: unknown): Record<string, unknown> | undefined => (v != null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
        const manifest: PersistedManifestEntry[] = Array.isArray(ind.manifest)
            ? ind.manifest.flatMap((n): PersistedManifestEntry[] => {
                  if (typeof n === 'string') return [n];
                  if (n != null && typeof n === 'object' && typeof (n as { name?: unknown }).name === 'string') {
                      const e = n as { name: string; inputs?: unknown; props?: unknown; hidden?: unknown };
                      const inputs = bag(e.inputs);
                      const props = bag(e.props);
                      const hidden = e.hidden === true;
                      return [inputs || props || hidden ? { name: e.name, ...(inputs ? { inputs } : {}), ...(props ? { props } : {}), ...(hidden ? { hidden } : {}) } : e.name];
                  }
                  return [];
              })
            : [];
        // Native entries mirror the manifest shape: bare types pass as-is; object entries
        // keep only a string type, a plain-object input bag, and a true hidden flag.
        const natives: PersistedNativeEntry[] = Array.isArray(ind.natives)
            ? ind.natives.flatMap((n): PersistedNativeEntry[] => {
                  if (typeof n === 'string') return [n];
                  if (n != null && typeof n === 'object' && typeof (n as { type?: unknown }).type === 'string') {
                      const e = n as { type: string; inputs?: unknown; hidden?: unknown };
                      const inputs = bag(e.inputs);
                      const hidden = e.hidden === true;
                      return [inputs || hidden ? { type: e.type, ...(inputs ? { inputs } : {}), ...(hidden ? { hidden } : {}) } : e.type];
                  }
                  return [];
              }).map(successorNative)
            : [];
        out.indicators = { manifest, natives };
    }
    const ext = sanitizeExt(c.ext);
    if (ext) out.ext = ext;
    return out;
}

function sanitizeSync(raw: unknown): SyncOptions | null {
    if (raw == null || typeof raw !== 'object') return null;
    const s = raw as Record<string, unknown>;
    const out: SyncOptions = {};
    for (const kind of SYNC_KINDS) {
        const v = s[kind];
        if (v === true) out[kind] = true;
        else if (v != null && typeof v === 'object') {
            const groups: Record<string, string> = {};
            for (const [id, g] of Object.entries(v as Record<string, unknown>)) if (typeof g === 'string') groups[id] = g;
            if (Object.keys(groups).length > 0) out[kind] = groups as SyncSetting;
        }
    }
    return Object.keys(out).length > 0 ? out : null;
}

function sanitizePanels(raw: unknown): PanelsState | null {
    if (raw == null || typeof raw !== 'object') return null;
    const p = raw as Record<string, unknown>;
    const out: PanelsState = {};
    if (typeof p.open === 'string' && p.open) out.open = p.open;
    if (p.widths != null && typeof p.widths === 'object') {
        const widths: Record<string, number> = {};
        // Widths are clamped again by the panel that receives them; here we only reject values
        // that are not a usable number at all.
        for (const [id, px] of Object.entries(p.widths as Record<string, unknown>)) {
            if (typeof px === 'number' && Number.isFinite(px) && px > 0) widths[id] = px;
        }
        if (Object.keys(widths).length > 0) out.widths = widths;
    }
    if (Array.isArray(p.pinned)) {
        const pinned = p.pinned.filter((id): id is string => typeof id === 'string' && id !== '');
        if (pinned.length > 0) out.pinned = [...new Set(pinned)];
    }
    return out.open || out.widths || out.pinned ? out : null;
}

function sanitizeTrackSizes(raw: unknown): Record<string, TrackSizes> | null {
    if (raw == null || typeof raw !== 'object') return null;
    const out: Record<string, TrackSizes> = {};
    for (const [layoutId, ts] of Object.entries(raw as Record<string, unknown>)) {
        if (ts == null || typeof ts !== 'object') continue;
        const t = ts as Record<string, unknown>;
        const entry: TrackSizes = {};
        for (const axis of ['cols', 'rows'] as const) {
            const arr = t[axis];
            if (Array.isArray(arr) && arr.length > 0 && arr.every((w) => typeof w === 'number' && Number.isFinite(w) && w > 0)) {
                entry[axis] = arr as number[];
            }
        }
        if (entry.cols || entry.rows) out[layoutId] = entry;
    }
    return Object.keys(out).length > 0 ? out : null;
}
