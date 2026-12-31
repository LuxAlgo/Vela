# The workspace (multi-chart)

`@luxalgo/vela/workspace` is the multi-chart shell: a grid of full Vela™ charts behind **one
shared data feed**, wrapped in **one shared chrome** — topbar (symbol / timeframe /
style / **layout** dropdowns, indicator picker, alerts), one drawing toolbar, object
tree, data window, bottom bar, one keyboard map — that always **reflects and acts on the
ACTIVE cell**. Cells are switched in place (`setMarket` under the hood), so indicators,
drawings, and your subscriptions survive every symbol/timeframe change.

```ts
import { VelaWorkspace } from '@luxalgo/vela/workspace';
import { PineWorkerEngine } from '@luxalgo/vela-pinets'; // Vela™ ships no engine — see ./scripting-engines.md
import { BinanceProvider } from '@luxalgo/vela/providers/binance';

const ws = new VelaWorkspace('#app', {
    layout: '4', // '1' | '2h' | '2v' | '4' | '8' | picker ids ('g3x2') | a registerLayout() id
    //           // `false` = SINGLE-CHART mode: one cell, no layout picker or sync
    //           // switches anywhere, `setLayout` no-ops, no `cells` entry needed
    // Chart options at the TOP LEVEL are every cell's DEFAULT — the same words the
    // widget (and the bare chart) use. `cells` overrides them per cell; a cell's NAME
    // is its durable identity, DECLARATION ORDER fills the layout's slots:
    symbol: 'BTCUSDT',
    timeframe: '60',
    cells: {
        btc: { symbol: 'BTCUSDT', timeframe: '60' }, // 1st declared → 1st slot
        eth: { symbol: 'ETHUSDT', timeframe: '15' }, // slots 3–4: no entry → pure defaults
    },
    providers: { binance: () => new BinanceProvider() }, // registered ONCE, shared by every cell
    engines: { pine: () => new PineWorkerEngine() }, // instantiated per cell (a worker each)
    live: true,
    theme: 'dark',
    sync: { viewport: true }, // optional links — see below
    persist: true, // state persistence (localStorage by default — see State & persistence)
});
```

**One options vocabulary.** `VelaWorkspaceOptions` = the widget's chart options (all of
`VelaOptions` except `height` — the grid sizes its cells) + the shared shell surface
(`providers`, `engines`, `indicators`, `timeframes`, `timezone`, chrome toggles,
`persist`/`storage`) + the grid's own options (`layout`, `cells`, `sync`,
`drawingToolbar`, `maxWebglCells`, `alertCap`). A chart option means the same thing
everywhere: on the widget it configures *the* chart, here it is the *default* of each
cell — `upColor`, `glow`, `logScale`, `animations`, `defaultLanguage`, even `renderer`
all apply to every cell. An explicit `nativeBackend` (other than `'auto'`) wins over
the `maxWebglCells` budget policy.

The `drawings` option applies here too, mapped onto the SHARED drawing surface:
`false` removes it entirely — no toolbar, no mobile drawings entry, no tool pill (the
programmatic `chart.drawings` API stays) — and `{ tools }` / `{ groups }` pick what
the shared toolbar offers. Only its `toolbar` sub-key changes meaning: one shared bar
serves the grid, so per-cell in-chart bars never render (`drawingToolbar: false` hides
the shared bar itself).

Alerts from every cell aggregate in the topbar bell, newest first, each entry naming
its source as `SYMBOL timeframe Indicator`; `alertCap` bounds how many are kept
(default 50). `ws.toast(message, kind?, durationMs?)` shows a host notice on the same
surface.

## Single chart (`layout: false`)

`layout: false` pins the workspace to **one chart**: the layout picker and the sync
switches disappear (desktop and mobile), `setLayout` is a no-op, and no `cells` entry
is needed — the top-level chart options seed the single chart. Everything else on this
page applies unchanged; the state document is simply the single-cell case
(`layout: '1'`, one `charts` entry).

```ts
const chart = new VelaWorkspace('#chart', {
    layout: false,
    symbol: 'BTCUSDT',
    timeframe: '60',
    providers: { binance: () => new BinanceProvider() },
    persist: true,
});
```

> **Migrating from `VelaWidget`.** The old single-chart class is deprecated and now
> wraps exactly this. Replace `new VelaWidget(el, opts)` with
> `new VelaWorkspace(el, { ...opts, layout: false })`; pass `persist: 'vela-widget'`
> to keep reading the state the widget stored. The widget-only `urlState` option is
> gone — encode `getState()` into your own URL scheme if you need shareable links.

## Cells and the active cell

A cell's **identity** is its declared name (`btc`, `eth`, … — the keys of `cells`), or
`c<N>` for a slot no entry declared. It is durable and never content: the symbol,
timeframe, style, indicators and drawings are mutable state *of that identity*. The
layout's own `c1`…`cN` are slot POSITIONS, and declaration order is what maps an identity
onto one. Identity is also what survives a layout change, so `4 → 2h → 4` restores the
third and fourth cells exactly (market, renderer config, drawings, indicators) from the
workspace pool.

```ts
ws.active;               // the ChartCell the shared chrome reflects/acts on
ws.chart;                // shortcut ≡ ws.active.chart (the widget.chart habit)
ws.cell('eth');          // a specific cell BY IDENTITY — the durable handle to hold
ws.cells();              // every live cell, in slot order
ws.setActiveCell('sol');
ws.setLayout('8');       // cells diff BY IDENTITY; identities past the new size pool their state
// Shrinking never pools the ACTIVE chart: if its slot would leave the layout, it
// moves into the last surviving slot instead (the other cells keep their order).
ws.setTheme('light');    // re-skins the shared chrome + EVERY cell live (also reachable from any cell's chart settings → Canvas → Theme)
ws.setLocale('de');      // one language, direction and formatting for EVERY cell and the shared chrome (see Localization)
ws.maximizeCell('sol');  // one cell over the whole grid (null restores) — pure presentation,
ws.maximizedCell;        //  the other cells keep everything; layout/state changes restore
ws.setFullscreen(true);  // the charts take the whole shell: the bars hide (false brings them back),
ws.fullscreen;           //  see Full screen
ws.swapCells('btc', 'eth'); // the two cells trade SLOTS (arrangement only — cells untouched)
ws.setBarHost('topbar', el); // a bar in an element of your page (null: back in the shell), see Bars in your own layout
ws.on('cell:active' | 'layout:changed' | 'cell:maximized' | 'fullscreen:changed' | 'cell:created' | 'cell:destroyed' | 'cell:priceStyle' | 'state:changed' | 'locale:changed', cb);
```

**Rule of thumb:** hold the cell (or its identity), read `cell.chart` at the point of
use. The chart instance survives market changes and only dies when its cell leaves the
layout (`cell:destroyed`). Host code that tracks cells should **follow
`cell:created`/`cell:destroyed`** rather than snapshot `ws.cells()` once: a later
`setLayout` (or a restored document) mints cells that a one-time snapshot never sees.

Layouts live in a registry (`registerLayout` from `@luxalgo/vela/workspace`), and the topbar's
**layout dropdown** composes them on a 4×4 grid canvas: hover previews the full
*columns × rows* rectangle from the top-left (the table-insert idiom); a click
applies it immediately. Rectangles matching a classic preset (`1`, `2h`, `2v`, `4`,
`8`) reuse it; anything else gets a self-describing dynamic id (`g3x2` = 3 rows ×
2 columns) that resolves without registration (persisted picks restore across boots).
Plugin layouts the canvas cannot express (bespoke `areas`) list as labeled rows under
the canvas, so `registerLayout` contributions keep appearing automatically. In code,
the same composition is `layoutForGrid(rows, cols)` (exported from `@luxalgo/vela/workspace`),
handed to `ws.setLayout(...)`. A registered layout's `label` may be a message (`msg()`), and
`layouts(ws.i18n)` and `layoutDefinition(id, ws.i18n)` read every label as text in the
workspace's language (English without a translator); read them again after `locale:changed`.

Splitters between cells resize the grid tracks (double-click a divider for an even
split).

Each cell also carries its own **view controls**: rest the cursor near the bottom
center of a chart (the same reveal as the jump-to-latest button) and a small cluster
appears — a drag handle, zoom out, zoom in, maximize, and reset. The drag handle
(the dotted grip at the left) moves the chart within the grid: hold it, sweep onto
another chart — a dashed ring previews the target — and release to trade slots
(`swapCells` behind a gesture; releasing anywhere else cancels). Maximize is
`maximizeCell` behind a button: that one chart takes the whole grid, restore (or a
layout switch) brings the grid back, and nothing about the hidden charts is lost.
Reset re-enables auto price scaling and frames the full history — the context menu's
"Reset view". On single-cell grids the drag handle and maximize stay away; zoom and
reset remain.

On **mobile** the hover clusters don't apply (no cursor to reveal them — the per-pane
hover buttons stay away too, though a collapsed pane keeps its expand chip). The
mobile bottom bar carries a **maximize stop** instead: one tap isolates the current
chart over the grid, and the stop lights up as an inverse chip whenever something is
isolated — the chart itself, or a pane inside it (a double-tap in the plot maximizes
a pane). Tapping the lit stop restores the view.

### A timeframe the source never serves

Timeframe menus dim choices the active symbol cannot serve. Favorite shortcuts hide
those choices while keeping them saved for other symbols. Quick entry stays open with
an explanation when the active symbol cannot serve a typed timeframe, including one
outside the configured presets.

When a cell's data source refuses the requested timeframe for good — a monthly economic
series asked for hourly bars, which a provider signals with a `DataUnavailableError` (see
[Adding a data provider](../contributing/adding-a-data-provider.md#failures-transient-or-permanent))
— the cell switches to the timeframe the source suggests (its `default`, else its `finest`)
and a toast says so: *GDP is not available at 1h. Showing 1D instead.* The timeframe the user
asked for stays the cell's own:

- `cell.requestedTimeframe` reads it, the saved state keeps it, and the `timeframe` sync link
  shares it, never the fallback.
- The next symbol that serves it runs it again.
- `cell.timeframe`, the topbar and the status line show the timeframe the chart runs.
- Picking a timeframe by hand (the topbar, a range chip, `ctx.setTimeframe`) makes it the
  requested one, the fallback included.

A source that suggests no other timeframe gets an error toast, and the chart keeps the
timeframe as set. The cell never chains switches: a refused fallback is only reported.

### A style the symbol's data cannot draw

A symbol whose source has one value per bar (`SymbolInfo.ohlc: false`, an economic series;
see [Adding a data provider](../contributing/adding-a-data-provider.md)) has nothing to show in
candles, bars or Heikin Ashi, nor in a plugin chart type whose `supports` rules it out. On such
a symbol the cell draws a line instead, and the style menus (the topbar, the mobile drawer, the
chart settings dialog) show those styles greyed out, with a tooltip saying why. The style the
user chose stays the cell's own:

- `cell.requestedPriceStyle` reads it, and the saved state keeps it.
- The next symbol that can draw it shows it again.
- `cell.priceStyle`, the topbar and the status line show the style the chart draws;
  `cell.unavailablePriceStyles()` lists the greyed ids.
- Picking a style by hand on such a symbol (a line, an area…) makes it the cell's style.

Nothing is greyed while the symbol's facts are still loading, or when its source states none.

## Sync links

Per kind — `viewport`, `symbol`, `timeframe`, `crosshair`, `drawings`, `style` — link
every cell (`true`) or named groups keyed by cell IDENTITY (`{ btc: 'a', eth: 'a',
sol: 'b' }`: only same-group cells follow each other). Cross-timeframe viewport groups
align on the **right edge** (a finer-timeframe cell clamps the window to its own
minimum zoom). The `timeframe` link carries each cell's requested timeframe, never one a
source forced on a cell ([A timeframe the source never serves](#a-timeframe-the-source-never-serves)).

`crosshair` mirrors the pointer's TIME onto same-group cells as a **ghost crosshair**
(a dimmed vertical line snapped to each follower's own bar, with its time chip);
leaving the origin clears every ghost. The ghost needs the renderer's optional
`setExternalCrosshair` seam — the native renderer has it; a custom renderer without it
simply never shows one (enabling warns only when NO cell could).

`drawings` copies each **newly created** drawing onto the same-group cells that show
the **same market** — a drawing's anchors are a time and a price on one instrument, so
a cell on another symbol never receives it — and keeps the set **linked**:
moving/restyling/deleting any member follows on its peers (while the link stays on).
Two cells show the same market when their symbols name the same ticker, with or without
a venue in front (`BTCUSDT` and `binance:BTCUSDT`), so the same ticker on two venues is
one market here. Placement itself mirrors **live**: while you are
still clicking anchors, the followers show the in-progress shape as a reduced-opacity
ghost (the same seam as crosshair ghosts — a custom renderer without it simply syncs
at completion). Dragging a linked drawing mirrors live the same way: its copies move
(or reshape) with it while the pointer is down, the release saves the result on every
member, and a drag cancelled with Escape puts the copies back. **Undo and redo** follow
too: a linked drawing the step takes away, changes or brings back does the same on its
peers. `chart.drawings.fromJSON` loads a cell's own drawings, so it copies none of them onto
peers, except linked drawings that were deleted and that the document puts back unchanged
(`clear()`, then `fromJSON`). To restore every linked cell at once, use `applyState`. Link
membership is session-scoped and survives a toggle-off: turning
the link off freezes create/edit/delete propagation (and clears placement ghosts and
mirrored drags) but
keeps the in-memory pairs, so re-enabling resumes edit/delete for drawings that were
linked earlier in the session. Drawings created while the link was off stay
independent — re-enabling never copies them onto peers.

The pairs themselves are not saved. When the link is on after a reload (or
`applyState`), drawings with identical content (type, pane, anchors, style, text and
per-type settings) on same-group cells are linked again, so drawings synced in an
earlier session keep moving, restyling and deleting together, in documents saved by
any version. Identical duplicates pair one to one, in each cell's drawing order. A
copy edited while the link was off no longer matches and stays independent. Turning
the link on applies the same rule to the drawings on screen, on top of the pairs
already made in the session, so drawings restored while the link was off link once
it comes on.

Cells a later layout change adds to a linked group arrive with every drawing of the
active cell (or of another group member when the active cell is outside the group),
including drawings made while the link was off or on a one-chart layout. The copies
are linked like any synced drawing and add no undo steps on the new cell. A cell
returning to the grid refreshes the linked copies it already holds instead of
duplicating them; copies it restored from a saved document link by content first.

A cell that changes symbol leaves the link of the market it showed and joins the one
it arrives on. What happens to its drawings follows the chart's own setting:

- **Drawings stay on the chart across symbols** (the default). The cell carries its
  drawings with it. A linked copy it carries stops following the cells it left; copies
  that several cells carry to the same symbol stay linked to each other.
- **Drawings belong to the symbol** (`drawings: { clearOnSymbolChange: true }`, with a
  host that puts each symbol's saved drawings back). Once the switch has landed and
  the host has restored the symbol's drawings, the cell is brought in line with the
  cells already on that market, the same way a cell added by a layout change is: it
  receives their drawings, linked. A linked copy it already holds takes the edits made
  while it showed another symbol, or passes on its own when it holds the later edit,
  and one whose set was deleted in the meantime is deleted. The cell keeps the other
  drawings it had saved for the symbol, and never sends them to the group. A restored
  document (`applyState`) is not brought in line: its drawings are the ones it
  carries.

  From the start of the switch until it has landed, the cell is out of the link: it is
  empty, and its saved drawings are not back yet. A drawing made, edited or deleted on
  another cell meanwhile does not reach it then; the cell catches up when it lands. The
  same holds for a cell that comes back from a symbol whose bars never arrived.

  The host's restore must run from a `market:changed` listener, before it returns. A
  restore that answers later finds the chart already holding the group's drawings, and
  a host that only fills an empty chart then never puts the saved ones back: keep the
  restore synchronous where the link is offered.

Which edits and deletions a cell missed is known for the session only. After a reload,
a copy that was edited while its cell showed another symbol no longer matches the
original: it stays as an independent drawing beside the one the cell receives.

`style` mirrors the chart's presentation across same-group cells: the settings
dialog's **Symbol** tab looks (candle body, border and wick colors, the bar, line,
area and baseline styles, bar spacing, the animation switches and the watermark
toggles), its **Canvas** tab (background and text, grid, pane separators, margins),
its **Scales and lines** tab (price-scale mode, last-price line and labels, crosshair
style), its **Status line** tab (segment toggles, indicator titles and values), and
the session shading colors. A candle-based chart type registered by a plugin shares
the candle colors it stores; its own settings section stays per cell, because those
settings can depend on the cell's market. Editing any of them on one cell applies
the same change to its group, and enabling the link aligns the group to the active
cell once. Cells a later layout change adds to a linked group inherit the group's
presentation on arrival (from the active cell when it belongs to the group). The
chart type itself stays per cell — a candles cell and a line cell keep their types
and share their colors — and so do the **Auto** scale setting, baseline price and **Events** tab. The
display timezone and theme are already workspace-global, so neither rides this link.

**Symbol**, **Interval** (timeframe), **Crosshair** and **Style** are also switches
in the topbar's layout dropdown (its SYNC section), and **Drawings** is a toggle on
the shared drawing toolbar (the pen-with-panes icon under stay-in-drawing-mode). A
switch reflects the simple all-cells form (`true`/off); flipping one overrides a
host-set group record with plain on/off — group records stay an API-only shape.

```ts
ws.sync.set('viewport', true); // aligns followers to the active cell, then follows pans
ws.sync.set('symbol', { btc: 'watch', eth: 'watch' });
ws.sync.set('crosshair', true); // hover any cell → ghost time-line on all the others
ws.sync.set('drawings', true); // draw on any cell → the same drawing on the others showing its symbol
ws.sync.set('style', true); // every look in the settings dialog mirrors on all the others
ws.sync.get('viewport'); // true
ws.sync.state(); // { viewport: true, symbol: {...}, crosshair: true, drawings: true, style: true }
```

## Watching what the cells compute

Every cell runs its own engine session, so a script's runs are per-cell. The workspace
relays them as one event, tagged with the cell identity — **one subscription covers the
whole grid**, cells created by a later layout change included:

```ts
ws.on('script:run', (run) => {
    run.cell;              // 'btc' — which cell computed
    run.title;             // the script's declared title
    if (run.cause === 'bar') persist(run.cell, run.strategy);
});
```

The payload is the chart-level [`ScriptRun`](./api-reference.md#capturing-what-a-script-computes)
plus `cell`; everything there — `cause`, `forming`, `plots`, `vars`, `strategy`, `trades()` —
applies unchanged.

## Following price-style switches

A cell's style switch (candles → line, area, a chart type, …) is relayed the same way:
`cell:priceStyle` carries the cell identity with the chart-level
[`priceStyle:change`](./api-reference.md#chart-level-events) payload. Only the cell whose
style changes emits, whatever the path — the topbar style menu, `ctx.setPriceStyle`,
`chart.renderer.set('priceStyle', …)`, the chart settings dialog, a config template, or a
state document applied in place. The event is synchronous and fires before that cell
repaints, so the cell still shows the outgoing style while your listener runs:

```ts
ws.on('cell:priceStyle', ({ id, from, to }) => {
    const cell = ws.cell(id)!;
    cell.priceStyle; // still `from`
    const outgoing = cell.chart.renderer.screenshotCanvas(); // the old frame, to animate from
    animateSwitch(cell, outgoing, to);
});
```

Don't change the style again from inside the listener.

## Bar replay across the grid

`ws.replay` rewinds **every cell at once** and replays them on one clock. It takes the same
verbs as a chart's [`chart.replay`](./api-reference.md#chartreplay--the-bar-replay-control-surface):
`start`, `step`, `stepUpdate`, `play`, `pause`, `stop`, `state`, `bounds`, plus `on` for the
`replay:*` events.

```ts
await ws.replay.start({ from: Date.UTC(2024, 5, 3, 14), cell: 'btc' }); // read on the 'btc' cell (default: the active one)
ws.replay.play(1000);
ws.replay.on('replay:step', ({ cursorTime, remaining }) => updateUi(cursorTime, remaining));
```

- **One replay time, no look-ahead.** `from` is read on one cell the way `chart.replay.start`
  reads it, and the close of that cell's last kept bar becomes the shared replay time. Every
  other chart keeps exactly the bars that had **closed** by then: next to a 1h chart rewound to
  10:00, a 15m chart shows its 10:45 bar and a daily chart ends on the day before. A market
  closed over the weekend never shows Monday while the clock is still on Sunday.
- **A chart whose history starts later waits.** A cell that cannot reach the shared time (its
  market started later, or its source serves no further back) shows no bars, never bars from
  ahead of the clock, and reveals its first bar once the clock reaches that bar's close. When
  `from` itself is out of the reference cell's reach, that cell starts a screen of bars into
  its history, as `chart.replay.start` does, and `replay:start` reports `clamped`.
- **The finest timeframe sets the pace.** A step moves the clock to the next bar close on any
  chart, and each chart reveals what closed by then, so a coarser chart shows its bar the
  moment it completes. In a multi-chart layout, bars are revealed whole. A single-chart
  layout hands every call to that chart's own replay, including
  [tick replay](./api-reference.md#tick-replay).
- **The grid can change underneath.** A cell added by a layout change joins at the shared
  time; a cell switching symbol rejoins once its new bars load; a timeframe switch keeps the
  cell's place.
- **It ends everywhere together**, with `stop()` or when any chart reaches its last bar.
- **The state follows the active cell.** `state.active`, `playing` and `intervalMs` describe
  the whole workspace; `cursorTime`, `remaining` and `nextTime` (and `bounds`) read the
  active cell's chart, and the `replay:step` / `replay:tick` events report it.

A contribution drives it as `ctx.replay`. Driving one cell's `chart.replay` directly still
replays that chart alone. The cut rule is exported for interfaces that preview it:
`barClose(open, timeframe)` is when a bar closes (calendar months for month-based
timeframes), and `lastOpenClosedBy(time, timeframe)` is the last bar open a chart keeps at a
given replay time — for example, the spot for a ghost crosshair
(`renderer.setExternalCrosshair`) marking where each chart would be cut.

## State & persistence

The state SURFACE is the product; persistence is an adapter on top of it.

### Reading and restoring the whole workspace

```ts
const state = ws.getState();
// → { version: 1, layout, trackSizes?, activeCellId?, sync?, timezone?, favorites?,
//     timeframeFavorites?, drawingTools?, indicatorPresets?, charts: […], ext? }
// `drawingTools` = { defaults?, templates?, magnet?, stay? }: each drawing tool's remembered
// settings (what its next drawing starts from), its saved styles, the magnet and
// stay-in-drawing-mode — shared by every chart of the workspace, like the favorite stars.
// `indicatorPresets` = each indicator's saved templates and default (`chart.indicatorPresets`),
// shared by every chart too. Present (even `{}`) on restore, it replaces the workspace's.
// One ORDERED `charts` entry per cell, live AND dormant — array position i restores
// into slot i, `id` is the cell's durable name: { id: 'btc', symbol, provider?, timeframe,
//   priceStyle, bars?, watermark?, indicatorTitles?, indicatorValues?, statuslineParts? ({ logo?, name?, market?,
//   ohlc?, change? }: the status line's segments), rendererConfig (renderer.getConfig() document),
//   drawings (drawings.toJSON() document), indicators: { manifest, natives },
//   ext? (third-party per-chart state, by namespaced key) }
// `ext` bags (document root and per chart) carry PLUGIN state — written and restored by
// handlers plugins register (registerStatePersistence, see the plugin SDK); entries pass
// through opaquely, so a document never loses them when the plugin isn't loaded.

ws.applyState(state); // untrusted-safe: malformed fields dropped; same-shape documents
//                    // apply IN PLACE (charts, handles and subscriptions survive),
//                    // structural changes rebuild the grid
ws.on('state:changed', () => {
    /* debounced (~500ms) — re-pull getState() */
});
```

Each cell stores its chart-wide **Values** setting in `indicatorValues`. Right-clicking
an indicator's legend row and changing **Indicator values** saves a
`legendValuesVisible` override on that instance in `indicators.natives` or
`indicators.manifest`. For example, `{ type: 'volume', legendValuesVisible: false }`
keeps the volume bars visible and hides their number. Entries with no override,
including older string entries, follow the chart setting. Changing **Values** for
the chart clears its individual overrides.

If a plugin saves its own scripts, it can read `handle.legendValuesVisible` and call
`handle.setLegendValuesVisible(savedValue ?? null)` as soon as it adds the script.

`getState()` is the SDK's one call to read the **config and current content of every
chart**; `applyState()` is its inverse. Custom flows — server-side snapshots, share
links, layout templates — compose these two directly and need none of the plumbing
below. There is deliberately **no built-in URL persistence**: a host wanting shareable
links encodes `getState()` into its own URL scheme and calls `applyState()` at boot.

One format for every shape: the [single-chart mode](#single-chart-layout-false) speaks
the same triplet (`getState`/`applyState`/`state:changed`) and writes the same document
with one `c1` cell — a saved single chart drops into a grid slot as-is, and a cell's
state restores into a single-chart shell.

### The `persist` option and the storage interface

```ts
new VelaWorkspace('#app', { persist: true }); // key 'vela-workspace'
new VelaWorkspace('#app', { persist: 'my-key', storage: myAdapter });
```

`persist` writes the state document through a **storage adapter** and restores it as
defaults at construction (synchronous adapters restore before the first paint; async
ones late-apply when they resolve). Writes are debounced ~500ms and flushed on
`beforeunload` and `destroy()`.

**The default adapter is localStorage** — the same default as the widget, so
`persist: true` survives reloads out of the box. An in-memory, session-lived adapter
stays available for state that must NOT outlive the page
(`import { memoryStorageAdapter } from '@luxalgo/vela/workspace'`). Any backend fits through
this interface (one contract for both shells):

```ts
/** Both methods may be synchronous (localStorage-like) or return promises (REST/IndexedDB). */
interface VelaStorage {
    get(key: string): string | null | Promise<string | null>;
    set(key: string, value: string): void | Promise<void>;
    remove?(key: string): void | Promise<void>;
}
```

Example — a REST-backed store (per-user server-side workspaces):

```ts
import { VelaWorkspace } from '@luxalgo/vela/workspace';
import type { VelaStorage } from '@luxalgo/vela/widget'; // one storage contract for both shells

const restStorage: VelaStorage = {
    async get(key) {
        const res = await fetch(`/api/workspaces/${encodeURIComponent(key)}`);
        return res.ok ? res.text() : null;
    },
    async set(key, value) {
        await fetch(`/api/workspaces/${encodeURIComponent(key)}`, { method: 'PUT', body: value });
    },
};

new VelaWorkspace('#app', { persist: 'main', storage: restStorage /* … */ });
```

Notes: writes are fire-and-forget (the UI never blocks on storage); a remote adapter
that must survive tab-close should use `navigator.sendBeacon` in its `set`. A saved
state referencing a plugin layout id restores only if that layout is registered
(`registerLayout`) before `applyState` runs; the layout picker's dynamic ids (`g3x2`)
are self-describing and always resolve.

## Options (summary)

**Chart options** (every key of [the chart's options](./options.md) except `height`) sit
at the top level and are each cell's **default** — `symbol` (bare = first declared
provider; an `EXCHANGE:` prefix pins a venue), `timeframe`, `bars`, `priceStyle`,
`data`, `visibleRange`, `theme`, `live`, `volume`, `upColor`, `downColor`, `glow`,
`animations`, `logScale`, `currentPriceLine`, `drawings` (toolbar excepted),
`priceAxis`, `defaultLanguage`, `renderer`, `nativeBackend` (explicit value wins over the
`maxWebglCells` policy). The [localization options](./options.md#localization-options)
(`locale`, `direction`, `messages`, `numberingSystem`, `hourCycle`, `weekStart`,
`formatters`) are one choice for the whole workspace rather than per cell: every cell and
the shared chrome follow them, and `ws.setLocale(...)` changes them at runtime. `cells` overrides the market/view seeds per cell:
`{ symbol, timeframe, bars, priceStyle, data, visibleRange }`.

**Cell names are identities, not positions.** A `cells` key is free-form (`btc`, `main`,
…): it names the cell durably — persistence, `sync` groups and `ws.cell(name)` all speak
it — while DECLARATION ORDER decides which layout slot each one fills (first declared →
first slot). Any entry is optional (an undeclared slot boots on the defaults, with an
auto name); extra entries beyond the layout wait dormant and appear when a larger layout
reveals them. Purely-numeric names are rejected with a warning (JS object keys would
silently reorder them).

**Shell options** (shared with the widget, same semantics):

| Option | Default | What it does |
| --- | --- | --- |
| `providers` | — | Factories; the workspace instantiates ONCE onto the single shared feed. |
| `engines` | — | Factories; one instance per cell (merged over `registerDefaultEngine`). |
| `indicators` | — | Shared manifest; `enabled` entries auto-add to fresh cells. |
| `timeframes` | presets | Topbar timeframe presets. |
| `timezone` | `'Etc/UTC'` | Display timezone (every cell): an IANA zone, or `'exchange'` — each cell renders in its own market's zone (Chicago for a CME future, New York for a US equity, UTC for crypto), as declared by its provider's symbol metadata. |
| `statusline` / `watermark` / `bottombar` | `true` | Chrome toggles. |
| `topbar` | defaults | Declarative topbar composition — `{ left, right }` lists of the VISIBLE entries, in order (see [Composing the topbar](#composing-the-topbar)). |
| `indicatorPicker` | `true` | **Deprecated (removal in 0.7.0).** `false` removes the built-in indicator dialog's entry points. Replace it with the composition (omit `'indicators'` from `topbar.left` — same effect) or a plugin [slot override](../contributing/plugin-sdk.md#replacing-a-built-in-button--slot-overrides). |
| `layoutMode` | `'auto'` | Chrome size class — see [Mobile](#mobile). |
| `autofocus` | `false` | Focus the active chart on mount (off: an embedded workspace should not steal the page's focus). |
| `symbolMenuFromKey` | `true` | Typing a letter or `0` on a chart opens the symbol search, seeded with it. `false` leaves those keys to the page: for a host whose own shortcuts are bare letters, or whose symbol is chosen outside the chart. The symbol button still opens the search, and a digit from 1 to 9 still opens the timeframe entry. |
| `persist` / `storage` | off / localStorage | State persistence (see above). |

**Workspace options** (the grid's own):

| Option | Default | What it does |
| --- | --- | --- |
| `layout` | `'4'` | Initial grid — preset id, picker id (`g3x2`), `registerLayout()` id, or inline definition. `false` = [single-chart mode](#single-chart-layout-false). |
| `cells` | — | Per-cell overrides, keyed by FREE-FORM name = the cell's durable identity; declaration order fills the layout's slots (see above). |
| `sync` | off | Initial sync links (see above). |
| `drawingToolbar` | `true` | The one shared drawing toolbar (acts on the active cell). |
| `barHosts` | — | Mount the topbar, the drawing toolbar or the bottom bar in elements of your page (see [Bars in your own layout](#bars-in-your-own-layout)). |
| `maxWebglCells` | `8` | Above this many cells, every cell uses canvas2d (uniform look inside the browser's WebGL budget; `glow` unavailable there). |
| `alertCap` | `50` | Alerts the topbar bell keeps (oldest drop beyond it). |

Contributed actions/attachments (`@luxalgo/vela/plugin`) work unchanged — `ctx.chart` resolves
to the ACTIVE cell's chart; grid-aware plugins additionally get `ctx.cells`,
`ctx.activeCellId`, `ctx.setActiveCell(id)`, and `ctx.replay` (the
[grid-wide replay](#bar-replay-across-the-grid)).

## The indicator manifest

The shell takes its script library as **data** — an array (or `{ indicators: [...] }`
wrapper) of entries, inline or fetched from a URL, shared by every cell:

```json
[
    { "name": "EMA 20", "script": "//@version=5\nindicator(\"EMA 20\", overlay=true)\nplot(ta.ema(close, 20))" },
    { "name": "My RSI", "url": "/scripts/rsi.pine", "language": "pine", "enabled": false }
]
```

- `script` is inline source; `url` fetches it (relative to the manifest URL).
- `enabled: false` entries don't auto-add — they appear in the **Indicators** picker for
  the user to toggle on. Toggles are live and per cell, and survive market switches.
- A broken entry is skipped with a console warning — one bad script never takes the
  chart down. A failing manifest URL throws.

## Keyboard

The shell is keyboard-first (bindings act on the **active cell**):

- Type a **letter** or `0` anywhere on a chart → the symbol search opens, seeded with it.
  `symbolMenuFromKey: false` turns this off and leaves those keys to the page; the topbar's
  symbol button still opens the search.
- Type a **digit from 1 to 9** → the timeframe entry opens (`15`, `4H`, `D`, `3M`, … — a
  bare number is minutes, a bare letter means one unit; letters show in capitals).
- `alt+S` → download a PNG of the visible layout (every chart, or the
  maximized one). `?` → the shortcuts panel.
- `alt+Enter` → [full screen](#full-screen), and again to leave it. `Esc` leaves it too.
- `mod+↑/↓` glide-zoom, `mod+←/→` glide-pan with the exact feel and limits of a drag
  (toward now it rests on the newest candle plus the usual empty space). `alt+T` arms
  the trend line tool; `alt+H` / `alt+V` drop a horizontal / vertical line at the
  cursor — the drawing toolbar's menus show these chords beside the tools.
- Mouse: `Shift`+scroll pans through history instead of zooming, `Shift`+click starts
  the measure ruler at the cursor, and middle-click deletes the drawing under it.
- Drawing keys (undo/redo, copy/paste, delete, nudge) come from the core — see
  [Drawing tools](./drawing-tools.md).

Bindings are declarative descriptors on `ws.keymap` — `register({ id, keys:
'mod+shift+k', label, category, scope?, run })` — and are listed automatically in the
`?` panel. `'mod'` is ⌘ on macOS and Ctrl elsewhere. Scopes stack: the shell pushes
`'dialog'` while any of its dialogs is open, muting chart-scope bindings.

Shortcuts fire while keyboard focus is **inside the shell** (any click on a chart puts
it there). For a page where the chart is the main content, set `autofocus: true` so
they work from the very first keystroke, before any click.

## The chrome

- **Topbar** — symbol button (opens the search), timeframe dropdown (hover a row to
  star a favorite: starred timeframes sit as duration-sorted chips, the current one
  highlighted in place; an unstarred current sits next to the caret, and the caret
  opens the full list — or the combined label+caret when nothing is starred),
  chart-style dropdown (built-ins ∪ [plugin chart types](../contributing/plugin-sdk.md),
  with their icons and labels), the layout dropdown (multi-chart grids only),
  Indicators picker, undo/redo (same history as Ctrl+Z / Ctrl+Y), alerts bell,
  data-window and object-tree panel toggles, then any
  [contributed actions](../contributing/plugin-sdk.md#widget-actions--registerwidgetaction)
  in the right-hand cluster. The whole bar is composable — see
  [Composing the topbar](#composing-the-topbar).
- **Status line** — symbol + OHLC and change of the hovered bar (resting on the latest
  live bar), stacked above the renderer's indicator legend and dressed like its rows:
  hovering outlines the chip, and while the chart's price series is hidden the line
  dims, drops its value readouts, and shows an eye that brings the chart back.
  Right-clicking it opens an action menu with a
  toggle per element (logo, name, market status, OHLC, bar change — the same toggles
  as the settings dialog's Status line tab; hiding the name also hides the
  venue/timeframe beside it) plus hide/show for the chart's price series. In
  multi-cell grids it stays on one row — segments that don't fit the cell hide instead
  of wrapping (bar change first, then venue/timeframe, then the market badge; the logo
  + ticker always stay). While the chart replays past bars, the market badge gives way to
  a replay badge (the replay icon on the inverse chip), and the market status returns when
  the replay ends.
- **Object tree** — a docked panel grouping every item under the pane it belongs to. Each pane is
  one column read top to bottom as front to back: its drawings, its indicators and, in the main
  pane, the price series, all in draw order — new indicators and new drawings both start under
  the price, so the candles stay readable. Rows carry hide/show, lock and remove; right-clicking one opens the rest
  (duplicate, restack, and moving an indicator to another pane or a new one), and each pane's
  header carries its reorder/collapse/maximize controls. Rows are also draggable — onto a pane to
  move an item there, onto the band between two panes to open a new one, or to any slot in a
  pane's column to set draw order, a drawing under the candles or between two indicators included
  — with a ghost label and a drop hint while the drag is live. An indicator's row carries
  everything the indicator paints: its plots, fills, script drawings and tables all move through
  the stack together. Drawings can be multi-selected
  (Ctrl/Cmd-click) and bundled into a named group that hides, locks, deletes and drags as one
  block; groups live for as long as the chart and are not persisted. Kept in sync with the
  chart's events — a selection made on the chart (Ctrl/Cmd-click, a marquee) lights up every
  row it covers, and a pick made in the panel selects the same drawings on the chart.
- **Data window** — the other docked panel: the date and time of the bar under the crosshair,
  its OHLCV tinted with the bar's direction, then one section per indicator showing each plot's
  value in its own color, and one per drawing that reports values (a
  [custom drawing tool](./drawing-tools.md#custom-tools) can). It follows the crosshair and falls back to the latest bar when the
  pointer leaves the chart. The two panels share the dock, so opening one closes the other.
- **The dock** — the column both panels live in, and the one plugins extend
  ([`registerSidePanel`](../contributing/plugin-sdk.md#side-panels--registersidepanel)): every
  panel gets a toggle in the topbar's panel group, one panel shows at a time, and a panel that
  declares itself resizable has a drag handle on its inner edge (double-click returns it to its
  declared width). A panel may also declare itself an overlay: it then floats over the chart's
  right edge instead of shrinking the chart, and a pin in its header docks it as a column
  whenever you prefer that. Which panel is open, the widths you dragged and the panels you
  pinned are part of the saved state.
- **Bottom bar** — range chips, a live clock, and the timezone picker. Each chip switches
  the active chart's timeframe, **fetches the depth its window needs**, and frames it:
  `1D`→1m, `7D`→5m, `1M`→30m, `3M`→1h, `6M`→4h, `YTD`/`1Y`→1D, `5Y`/`ALL`→1W. Changing
  the timeframe by hand leaves range mode (the chip clears and the fetch depth returns
  to the chart's own `bars` setting). The picker's **Exchange** row (right under UTC) follows each
  chart's own market: a CME future renders in Chicago time, a US equity in New York, crypto
  in UTC — and in a multi-chart grid every cell reads its own market's clock. The bar's
  clock and offset show the active cell's zone. The chart settings' Time zone row (Symbol
  tab) is the same picker, Exchange included; picking a fixed zone anywhere switches the
  whole workspace back to that zone. The clock reads the same time as the price axis's
  countdown: your server's time once the page passes a source to
  `clockCorrection.setServerTimeSource`, so a computer clock that runs fast or slow moves
  neither (see [The clock](./api-reference.md#the-clock--clockcorrection)).
- **Context menus** — right-click the chart body for reset view, removing all drawings or all
  indicators, and the settings dialog; the price axis for that pane's own scale (autoscale,
  scale price chart only on the main price scale, invert, regular/percent/indexed/logarithmic, and the label and level toggles); the time axis
  for the display timezone. Every pane's price scale has its own menu, so a study pane's scale
  is independent of the main one. Each menu's settings entry opens the settings dialog on the
  tab that belongs to it — Canvas from the chart body, Scales and lines from either axis.
  Rows a plugin adds sort in with the built-in ones: by default after the built-in actions and
  before the settings entry at the bottom of the menu (see [Right-click menu
  actions](../contributing/plugin-sdk.md#right-click-menu-actions)).

### Full screen

Full screen leaves only the charts: the topbar, the drawing toolbar, the bottom bar and the
sidebar hide, and the open side panel closes. Leaving brings all of it back as it was,
including the panel. A split layout stays split.

- **The topbar button** enters full screen. It hides with the bar, so a short notice says
  how to leave.
- **`alt+Enter`** toggles it. The chord is listed in the `?` panel and can be rebound
  (`ws.keymap.rebind('chart.fullscreen', …)`).
- **`Esc`** leaves, once nothing else has a use for it. With a menu, a popover or a dialog
  open, a drawing selected, or a drawing tool armed, `Esc` closes or cancels that first, and
  the next press leaves. An armed tool returns to the cursor, because its toolbar is hidden.
- **In code**, `ws.setFullscreen(true | false)` enters and leaves, `ws.fullscreen` reads the
  state, and `fullscreen:changed` fires with `{ on }` whichever way it changed.

The shell keeps the size of its container: full screen never resizes the page or asks the
browser for its own full screen. A host that shows its own interface around the shell
follows the event to hide it:

```ts
ws.on('fullscreen:changed', ({ on }) => {
    document.body.classList.toggle('charts-only', on); // your header, your side columns
});
```

Full screen is view state. It is not saved with the workspace, and it applies to the desktop
layout only: on the [mobile layout](#mobile) the one bar is how the chart is driven, so
`setFullscreen(true)` does nothing there, and a shell that turns mobile leaves full screen.
Docked strips a plugin added stay where they are: the plugin that owns one decides, and
follows full screen through [`ctx.fullscreen`](../contributing/plugin-sdk.md#full-screen--ctxfullscreen).

### Dialogs

Every dialog opens over the page, not inside the chart it came from: the symbol search, the
indicator picker, chart, indicator and drawing settings, and any dialog a plugin builds with the
kit. A chart in a small panel shows them whole, and each one still acts on the chart that opened
it. There is nothing to set up, including when several workspaces share a page.

- **Panels that clip their content are fine.** If something around the chart would cut a dialog
  off or cover it (`overflow`, a `transform`, `contain`, a panel stacked above), the dialog moves
  to the browser's top layer. While it is there, nothing on your page can stack above it, a modal
  of yours included. `chart.renderer.closeDialogs()` closes the chart and indicator settings.
- **On the [mobile layout](#mobile)**, a dialog fills the shell when the shell is most of the
  screen. In a small panel of a wide page it opens as a phone-sized card over the page.

### Following menus and panels

Every menu, popover, dialog, drawer and side panel announces itself with a DOM event on its
own element: `vela:surface-open` once it shows, and `vela:surface-close` as it starts to
close, while it is still on screen and before it fades out or leaves the DOM. Both bubble, so
one listener on the chart's container follows all of its chrome without watching the DOM:

```ts
import { SURFACE_OPEN_EVENT, SURFACE_CLOSE_EVENT, type SurfaceEventDetail } from '@luxalgo/vela/ui';

container.addEventListener(SURFACE_OPEN_EVENT, (e) => {
    const { kind, trigger } = (e as CustomEvent<SurfaceEventDetail>).detail;
    // e.target is the surface: a .vela-menu, .vela-popover, .vela-dialog, .vela-drawer, .vela-panel …
});
```

`kind` is `'menu'` (submenus and the drawing toolbar's flyouts included), `'popover'` (select
lists, color pickers, mark cards, the layout picker), `'dialog'`, `'drawer'` or `'panel'`.
`trigger` is the element that opened it — a menu's button, a submenu's row, the control that
had focus when a dialog opened — or `null` when there is none (a right-click menu). A surface
created without an explicit host portals to `<body>`; listen on `document` to catch those too.

### Animating closes

Surfaces leave the screen at once by default. To animate them out, style the `data-closing`
attribute: as a surface starts to close (right after its `vela:surface-close`), Vela sets
`data-closing` on it and keeps it displayed but inert — it takes no clicks and no focus — until
every CSS animation or transition that the attribute started on it or inside it has finished,
then hides or removes it. These elements get the attribute:

| Element | Surface |
| --- | --- |
| `.vela-menu` | A dropdown or context menu, each submenu on its own. |
| `.vela-popover` | Select lists, color pickers and other kit popovers. |
| `.vela-dialog` and `.vela-dialog-backdrop` | A dialog and its scrim. |
| `.vela-drawer` and `.vela-drawer-backdrop` | A bottom sheet (mobile chrome) and its scrim. |
| `.vela-panel` | A side panel. |
| `.vela-lp` | The layout picker. |
| `.vela-dtb-flyout` | A drawing toolbar flyout. |

```css
@media (prefers-reduced-motion: no-preference) {
    .vela-menu[data-closing],
    .vela-popover[data-closing],
    .vela-dialog[data-closing],
    .vela-dialog-backdrop[data-closing] {
        animation: host-fade-out 150ms ease forwards;
    }
}
@keyframes host-fade-out {
    to { opacity: 0; }
}
```

- **Without exit CSS nothing changes**: no animation starts, so the surface closes at once.
- **The wait is capped at 1 second**, and an infinite animation inside the surface (a spinner)
  never holds it.
- **Reopening during the exit cancels it**: the same element loses `data-closing` and is
  interactive again. A surface its owner rebuilds on every open (the chart settings dialog)
  lets the previous copy finish its exit beside the new one.
- **A side panel reports closed at once** (its `open` state and the topbar button), but keeps
  its column until the exit ends. A panel that hands the column to another one, or that a
  restored state closes, leaves without an exit.
- **Reduced motion is yours to honor**: Vela waits for whatever your stylesheet starts, so
  guard the exit rules with `prefers-reduced-motion` as above.

## Composing the topbar

The `topbar` option DESCRIBES the bar: `{ left, right }` lists of the **visible**
entries, per side, in render order. A side you don't declare keeps its default — the
option is pure opt-in, and a shell without it behaves exactly as before.

```ts
new VelaWorkspace('#chart', {
    topbar: {
        // right undeclared ⇒ default right side (actions, alerts, panels, screenshot, fullscreen)
        left: ['symbol', 'timeframes', 'style', 'my-plugin.indicator-menu.open', 'undo-redo'],
    },
});
```

Entries come from one shared vocabulary:

| Entry | What it is |
| --- | --- |
| `'symbol'` | The symbol button (opens the search). |
| `'compare'` | The Compare symbol button (`+` beside the symbol button — opens the comparison picker, or a plugin's [slot override](../contributing/plugin-sdk.md#replacing-a-built-in-button--slot-overrides)). Omitting it removes the button, the mobile menu row, and skips building the comparison picker. |
| `'timeframes'` | The favorite chips + timeframe dropdown group. |
| `'style'` | The chart-style dropdown. |
| `'layout'` | The layout dropdown (renders on multi-chart shells only). |
| `'indicators'` | The Indicators slot — the built-in button, or a plugin's [slot override](../contributing/plugin-sdk.md#replacing-a-built-in-button--slot-overrides). Omitting it removes the button, the mobile stop, the `/` shortcut, and skips the picker dialog. |
| `'undo-redo'` | The undo/redo pair. |
| `'alerts'` | The alerts bell (badge included). |
| `'panels'` | The side-panel toggle group (object tree, data window, contributed panels). |
| `'screenshot'` | The screenshot slot — the built-in download button, or a plugin's override (which then also owns `mod+alt+S` and the mobile drawer button). |
| `'fullscreen'` | The [full screen](#full-screen) button. Omitting it removes the button and the `alt+Enter` chord; `ws.setFullscreen()` still works. |
| `'actions'` | The FLOW slot: where contributed actions not named in the lists land, per their declared `align` (may appear once per side). |
| any other id | A [contributed action](../contributing/plugin-sdk.md#widget-actions--registerwidgetaction)'s `id` — naming it PINS the action at that list position, overriding its declared `align`/`order`. |

The rules that make it predictable:

- **An explicit list is that side's complete contract.** Ids not listed do not render
  there — including contributed actions, when the side has no `'actions'` slot. It also
  **freezes** the side: chrome a future Vela™ release adds will not appear for a curating
  host (the deliberate trade-off of describing what IS there).
- **Hiding an entry removes its other entry points too**: the mobile counterpart (the
  more-drawer's undo/redo/screenshot buttons, alerts and panel rows, the mobile-bar
  indicators stop) and the entry's keyboard chord — `mod+alt+S` goes with
  `'screenshot'`, `alt+Enter` with `'fullscreen'`. Ctrl+Z / Ctrl+Y stay regardless of `'undo-redo'`: they belong to
  editing, not to the buttons.
- **Mobile keeps its own arrangement.** The composition decides *visibility* everywhere,
  but only the desktop bar takes the *ordering* — the mobile bar and drawers keep their
  touch-first layout.
- Separators are the shell's business — never listed.

The replace-a-built-in recipe pairs naturally with the plugin SDK: hide `'screenshot'`,
pin your own action in its place (`right: ['actions', 'alerts', 'panels',
'mytool.screenshot.open']`), and the contributed dropdown sits exactly where the
built-in button was.

## Bars in your own layout

The topbar, the drawing toolbar and the bottom bar can each live in an element of your page
instead of in the shell, for example in the tab row of a docking layout. The charts take the
room the bar leaves.

```ts
const ws = new VelaWorkspace('#chart', {
    layout: false,
    barHosts: { topbar: '#tab-row-slot' }, // also: drawingToolbar, bottombar
});

ws.setBarHost('topbar', null);             // back to its place in the shell
ws.setBarHost('topbar', '#tab-row-slot');  // and out again, at any time
```

- **It is the same bar.** Your [composition](#composing-the-topbar), the actions plugins added,
  its state and its shortcuts go along, and it keeps acting on its own workspace.
- **Its menus open over the page**, even from a row that hides its overflow.
- **It follows the shell's theme, language and layout mode.** The bar has no background of its
  own, so it takes your row's color.
- **You size the slot.** The bar fills the element you give it: leave the width the topbar needs,
  and a full height for the drawing toolbar.
- **On the [mobile layout](#mobile)** the mobile bar replaces the topbar and the bottom bar, and the
  drawing toolbar hides, wherever they are mounted. The layout follows the width of the chart, so
  for charts in panels narrower than about 640px, set `layoutMode: 'desktop'` to keep the bars.
- **Full screen** hides only the bars that are still in the shell.

## The sidebar

`sidebar: true` adds a toolbar along the shell's right edge, beside the topbar, the charts
and the bottom bar, so the shell has a toolbar on every side. It is off by default; a shell
without it keeps its layout exactly as before.

```ts
new VelaWorkspace('#chart', {
    sidebar: true, // or { top: [...], bottom: [...] }
});
```

- **It takes over the side-panel toggles.** On the desktop layout the panel buttons
  (object tree, data window, every contributed panel) move from the topbar to the sidebar;
  they stay in step with the dock either way.
- **Plugins add their own entries** with `registerWidgetAction({ target: 'sidebar', … })`
  (see the [plugin SDK](../contributing/plugin-sdk.md#the-sidebar)).
- **Its layout is declarative**, like the topbar's: `{ top, bottom }` list the entries of the
  upper section (from the top edge down) and of the lower section (anchored to the bottom
  edge). Entries are panel ids (`'objects'`, `'dataWindow'`, a `registerSidePanel` id),
  sidebar action ids, the flow slots `'panels'` and `'actions'` (everything of that kind not
  listed elsewhere, in order) and `'|'` for a separator. An undeclared section keeps its
  default: `top: ['panels']`, `bottom: ['objects', 'dataWindow', '|', 'actions']`.
- **Desktop only.** On the mobile layout the sidebar is hidden: the panels keep their rows
  in the three-dots menu, and the sidebar actions join them there.
- It sits outermost on the right, outside full-height `placement: 'column'` panels and any
  element a plugin docks at the edge.

## Mobile

In a container narrower than ~640px (or up to ~920px with a coarse pointer — a
tablet), the shell switches to its **mobile chrome**; `layoutMode: 'mobile'` or
`'desktop'` pins the choice. The mode is container-driven and live: resizing across
the breakpoint swaps the chrome in place, closing whatever was open in the other
presentation. Sheets and full-screen pickers act on the **active cell**.

What changes on mobile:

- **One bottom bar replaces both desktop bars**, left to right: the symbol button
  (full-screen symbol search), the timeframe button (a bottom sheet with the date-range
  presets on top and the timeframe grid below), indicators (the full-screen picker),
  drawings (a bottom sheet with a search bar, the tool groups as scrollable tabs, and
  favorite stars), a three-dots sheet (undo/redo, screenshot, chart type, the side
  panels, time zone, alerts, contributed topbar actions and — multi-chart grids only —
  a **Layout** entry with the same tap-to-apply grid canvas as the desktop dropdown,
  the sync switches below it), and chart settings.
- **The docked drawing toolbar hides.** Picking a tool from the drawings sheet arms it
  and shows a floating pill over the chart — the armed tool's icon, the magnet cycle,
  stay-in-drawing-mode, the eraser, and ✕ to disarm. Favorites keep working (stars in
  the sheet), so a radial-wheel-style picker built on them keeps its data.
- **Dialogs go full-screen** (as a card when the chart is only a small part of a wide page,
  see [Dialogs](#dialogs)) — symbol search, the indicator picker, indicator settings,
  and chart settings, where the section rail sits behind a burger button, a section's
  group list becomes scrollable tabs at the top, and instance strips scroll sideways.
- **Side panels** (data window, object tree, contributed) open over the chart instead
  of docking a column beside it.
- **The indicator legend starts collapsed** behind its count chip — tapping it opens
  the **object tree**, whose per-indicator action menu carries an "Indicator settings"
  entry, so everything the legend rows offered stays one tap away.
- **Touch gestures**: one-finger pan (with the usual fling), two-finger pinch zoom
  anchored between the fingers, and a **long-press** that inspects with the crosshair —
  the view stays put while the finger drives the readout; lifting clears it. A
  **double-tap** mirrors the desktop double-click: on the price axis it resets that
  pane's scale to auto, on the time axis it fits the view to content, and inside the
  plot it maximizes the tapped pane (price or indicator) — a second double-tap
  restores the split. The price/time axis strips still drag-rescale, and the button
  that jumps back to the most recent bar stays visible whenever the chart has data.

Embedders need nothing special: the mode also reaches the renderer's own chrome, and a
chart in a phone-sized *container on a desktop page* gets the same treatment — the
shell's own bounds, not the viewport, are what count.

## Theming

The `theme` option (`'dark'`, `'light'`, or a full theme object) skins the whole shell —
charts, topbar, menus, panels. Swap it at runtime with `ws.setTheme(...)`: every chart
re-skins live and the chrome follows, no rebuild. Users reach the same switch in chart
settings → Canvas → Theme. The built-in themes share the same candle colors, so
switching never recolors the series. A background, text, grid or border color a user
chose for one chart stays through the switch; the colors left to the theme follow it
(see [Options](./options.md#non-obvious-defaults-called-out)).

## Localization

The [localization options](./localization.md) apply to the whole workspace: every cell's
chart, the shared chrome, and cells a later layout creates. `ws.setLocale(...)` switches
them at runtime and emits `locale:changed` once every cell has switched; `ws.i18n` is the
workspace's translator, and contributed actions read it as `ctx.i18n`. The workspace root
carries `lang` once a locale is set and `dir` once a direction is.

## Customization

Three levels, shallow to deep:

1. **Design tokens** — all chrome is styled through `--vela-*` CSS custom properties
   (surfaces, borders, focus, radii, spacing, z-index). Override them on the container.
2. **Stable class names** — every component uses prefixed classes (`.vela-dialog`,
   `.vela-menu-item`, `.vela-sp-row`, …) your CSS can restyle.
3. **Contributed actions** — plugins and hosts add topbar buttons and context-menu items
   as data descriptors via
   [`registerWidgetAction`](../contributing/plugin-sdk.md#widget-actions--registerwidgetaction);
   the kit's primitives (`Dialog`, `Drawer`, `DropdownMenu`, `Tooltip`, `Popover`, `Checkbox`,
   `Select`, `NumberInput`, `Input`, `ColorField` / `buildColorPicker`,
   `KeymapManager`) are exported from `@luxalgo/vela/ui` for building your own panels against
   the headless core. Form controls share `md` (settings dialogs: 34px fields, hover
   steppers, chip colors) and a compact `sm` size so a host panel can match either
   surface.
