# Drawing tools

Vela™ ships an interactive **drawing-tools** layer: a docked toolbar and 79 on-chart
tools — trend lines, channels, Fibonacci, harmonic patterns, annotations, and more — that a user
draws, edits, and keeps on the chart. An app can add [tools of its own](#custom-tools). Drawings are anchored in **data space** (time + price), so
they stay locked to the bars across pan, zoom, timeframe changes, and reload — the same durability
a scripting engine's own drawing output gets.

The toolbar is **on by default** on the native renderer. Everything it does is also reachable from
code through the [`chart.drawings`](#driving-drawings-from-code) surface, and the whole model
persists to JSON.

> **Drawing tools vs script drawings.** This page is about the *interactive* tools a person places on
> the chart. They are distinct from the lines/boxes/labels an **indicator** emits as output —
> those are part of the neutral model and are covered under indicators.

---

## The toolbar

A flush vertical bar docked in a gutter on the **left** of the plot (the chart insets to its
right, so the bar never overlaps candles, the legend, or the axes).

- **Tool groups.** Each group is a single cell showing its **last-used** tool's icon. **Click the
  icon** to arm that tool. Multi-tool groups also show a small **arrow** on hover — click the arrow
  to open a **flyout** listing every tool in the group; pick one to arm it (and it becomes the
  group's new last-used icon). Click the arrow again to close the flyout.
- **Cursor.** The top button returns to select/idle (no tool armed).
- **Modes** (bottom of the bar) — renderer-local, mutually exclusive with each other and with any
  armed tool:
  - **Measure** — a transient ruler (click–move–click) that reports the price/%/bar delta. It is
    not saved as a drawing; it clears on the next press, pan, or zoom. **Shift+click** an empty
    spot starts a measurement right there, no toolbar trip needed (press-drag-release works too).
    The magnet snaps both endpoints; a **right-click** or **Escape** cancels an
    in-progress measurement and returns to the pointer (no context menu for that click).
  - **Eraser** — click a drawing to delete it, or press-and-drag across several to wipe them.
  - **Magnet** — a 3-state snap toggle: **off → weak → strong**. *Strong* always snaps a new
    drawing anchor **or measure-ruler endpoint** to the nearest candle's time + OHLC; *weak* snaps
    only when a candle point is within a few pixels of the cursor. Holding **Ctrl/Cmd** is a
    momentary *strong* override.
  - **Stay in drawing mode** — an on/off toggle (pen with a lock, under the magnet). When on,
    finishing a drawing leaves the tool armed so you can keep placing the same tool without
    re-picking it; when off, most tools disarm after one placement (the brush family always stays
    armed either way). Click the cursor button or press Escape to return to select/idle.
- **Tooltips.** Hovering any control briefly shows a small label beside it; a tool group's
  tooltip names the tool its icon will arm (the group's last-used one).
- **Favorites.** Every tool row in a flyout carries a **star** at its right edge (revealed on row
  hover, gold when set). Starring is a user preference, not document data: the set survives
  symbol/timeframe rebuilds, is persisted by the shell alongside the other UI state (`persist`),
  and is readable and writable from code — see below. Hosts and plugins can build their own UI on
  top of it (a favorites bar, a radial picker…).
- **Shortcut hints.** When the host binds a keyboard shortcut that arms or places a tool, the
  flyout row shows the chord beside the star (the shell binds `Alt+T` for the trend line and
  `Alt+H` / `Alt+V` for lines at the cursor out of the box). Hints are pushed as display strings
  via `chart.drawings.setToolShortcuts({ trendline: 'Alt+T', … })`, so they always match the
  host's actual bindings and platform formatting.

Arm a tool, then **click** to place its anchors (most tools, including shapes, are
click-then-move-then-click; freehand/brush is the exception and captures the drag path; the
polyline takes any number of clicks and finishes on **Enter** or double-click).

**Hold Shift for exact angles.** On the segment line tools (trend line, ray, extended line,
info line, trend angle, arrow), holding **Shift** after the first anchor rounds the line to
the nearest 45° step as drawn on screen — horizontal, vertical, or a perfect diagonal. It
works the same when dragging an endpoint of an existing line, and it temporarily overrides
the magnet so the locked angle is kept exactly.

## Editing a drawing

Select a drawing (click it) to show its **handles** and a compact **quick-settings popup** floating
beside it. The popup is built from each tool's own schema, so it shows only the controls that tool
supports — line color/width/style, endpoint markers, fill and text. The popup also locks and deletes the drawing, and
its overflow menu (the `⋮` button) duplicates it in place, reorders it (bring-to-front /
send-to-back), or resets its settings. A duplicate lands exactly on its source and becomes the
selection, ready to drag away. An app built on Vela can add its own buttons to the popup and
to the settings panel — an alert on the line, for example — and its own rows to the overflow
menu and to the chart's right-click menu over a drawing (see `registerDrawingAction` in the
[plugin SDK](../contributing/plugin-sdk.md#drawing-actions--registerdrawingaction)).

The popup stays inside the chart. On a chart too narrow for one row, such as a phone in portrait,
it wraps onto a second row, and the gear, lock, delete and `⋮` buttons wrap together. Resizing
the chart keeps the popup, the settings panel and an inline text edit open, moved back into view
when the new size leaves them out of it.

**Line endings.** Select **Start marker** or **End marker** on the floating toolbar or in the
settings panel. Each end can show **None**, **Circle** or **Arrow**. The first point you place
is the start, even when you draw from right to left. Arrows follow the stroke at each end.

Trend Line, Info Line, Trend Angle, Arrow, Polyline, Path, Curve and Brush have both controls.
Extending a trend line keeps its markers at the points you placed. Ray and Horizontal Ray have
only **Start marker**, at the finite end. Arrow and Path start with an end arrow. Choose **None**
to remove it.

From code, set `style.startMarker` and `style.endMarker` independently to `'none'`, `'circle'` or
`'arrow'`. For example, `chart.drawings.add('curve', { anchors, style: { startMarker: 'circle', endMarker: 'arrow' } })`
draws a curve from a dot to an arrow. On Trend Line and Arrow, the older `arrowLeft` and
`arrowRight` flags still apply when the corresponding marker is absent.

**The settings panel.** The popup's **gear**, or a double-click on the drawing, opens the full
settings panel, laid out the same way for every tool:

- **The look** — line color, width and dash, fill, endpoint markers and, on a trend line, whether it
  extends past either point to the chart's edge.
- **Price labels** — keeps the drawing's prices on the price scale, as chips in its line color:
  a horizontal line's or ray's one price, or the highest and the lowest point of any other
  drawing (a trend line's two ends, a rectangle's top and bottom). It is on for a new horizontal
  line or ray and off for every other tool, and each drawing keeps its own choice. The chips
  read like the scale (its precision, percent or indexed values) and move aside for the
  last-price chip, the indicator values and each other. A drawing with no price of its own
  (a vertical line) or whose text is the drawing (a note, a callout) does not offer it. From
  code: `chart.drawings.update(id, { style: { priceLabels: true } })`.
- **The tool's own options** — a Fib's levels, a position's sizing, a volume profile's rows, a
  regression channel's lines, and so on. Levelled tools list every level in a two-column grid
  (on/off, ratio, color), including the ones that are off.
- **Label** — the words, their styling and, on line tools, where they sit along the line and on
  which side. Placement options appear only once the label has words.
- **Points** — each anchor's price, editable, and its time in the chart's time zone. On a
  daily or coarser chart the point shows its bar's date, the same in every time zone.
- **Show on** — every timeframe, intraday only, 1H and up, or a custom set. The timeframe list
  appears only for a custom set, and a dot marks the chart's own timeframe. A drawing limited to
  other timeframes is neither painted nor clickable on this chart.

Sections fold to a one-line summary and reopen as you left them. Edits are live; **Cancel** (or
Escape) puts the drawing back as it was when the panel opened, points and timeframes included.
The panel leaves the chart usable: you can still drag the drawing's points while it is open. A resize does
not close it either: when the chart changes size (the window is resized, a phone's on-screen
keyboard opens, or your code calls `chart.resize()`), the panel, the popup and an inline text edit
stay open, and the panel and popup move back inside the chart if they no longer fit.

**Styles.** The bookmark button at the start of a selected drawing's toolbar, and the style
menu in the panel's header, list the styles you saved for the tool, by name. **Save as style…**
saves the drawing's current look under a name, with its text when it has some, and the × beside
a style (or **Delete** on a focused one) deletes it. Under the name field, **Save as style…** lists
the styles already saved for the tool, and typing narrows the list to the names that contain what
you typed. Pick one (click it, or the arrow keys then **Enter**) to save over it: the button then
reads **Replace** and says which style it replaces. Pressing it asks before saving over the
style, with **Cancel** focused; **Cancel** or **Escape** goes back to the name. A name already saved, in any case, replaces that
style and keeps its place in the list. Hover a style to preview it on the drawing and click it to
apply it. A style saved with text puts that text on the drawing; a style saved without text keeps
the drawing's own. **Reset to default** returns the drawing to the tool's factory look. The button
is hidden while several drawings are selected.

**Text is typed on the chart.** Placing a text annotation opens a blinking caret at the click point
next to an `Enter Text` placeholder, framed by a thin gray box that marks the text as being edited,
and the glyphs appear exactly where they will be painted as you type, at the annotation's default
**large** size. **Enter** starts a new line; a click elsewhere (or **Ctrl/Cmd+Enter**) keeps the
text, and **Escape** restores what was there before — a text annotation that was never typed into is
discarded rather than left invisible. Double-click existing text, or a callout, to reopen the same
inline editor.

Finished text keeps that frame as its selection cue: a plain text annotation shows the same thin box
when it is selected, and a fainter one while the cursor is over it — the words are the drawing, so
the frame is what tells you where it can be clicked, dragged, or restyled.

The quick-settings popup opens alongside the caret, exactly as it does for every other tool. For
annotations whose text _is_ the drawing — text, note, callout, comment, signpost — the text color and
size sit on the popup's bar, so restyling while you type is one click and the words on the chart
follow immediately; reaching for them does not end the edit. **Bold** and **italic** live under the
field behind the popup's **Text** button, next to the text they format. On shapes that merely carry a
label (a trend line, a box), all four controls stay in that panel with the label field.

Drag a handle to reshape; drag the body to move the whole drawing.

### Selecting several drawings

- **Shift+click** or **Ctrl/Cmd+click** a drawing to add it to (or remove it from) the selection.
- **Ctrl/Cmd+drag on an empty spot** sweeps a selection box: every drawing it touches joins the
  selection. Successive boxes accumulate.
- While Ctrl/Cmd is held, handles mark only what is selected — hovering a drawing no longer shows
  them — so the selection you are building is what you see.
- Dragging the body of a selected drawing then moves the **whole selection** together, as one
  undo step; a handle drag still reshapes just that one drawing. Locked members stay where they
  are. The selection survives the drag, and its popup comes back over the moved drawings.
- Delete, nudge, copy, duplicate — and a **middle-click** on any selected drawing — act on the
  whole selection too, each as one undo step.
- A **lock protects a drawing inside a group**: deleting a multi-selection — Delete, middle-click,
  or the popup's trash — removes only its unlocked members; the locked ones stay, still selected.
- Click an empty spot to clear the selection (a drag to pan keeps it).

### One popup for several drawings

Selecting several drawings opens a **single quick-settings popup** for all of them, floating
above their combined extent. It shows only the controls every selected drawing supports: three
trend lines get the full trend-line bar, while a trend line, a box and a text annotation share
just their common ground (text styling, lock, delete, the overflow menu) — controls a member
lacks disappear rather than showing disabled. Where the drawings agree the control reads
normally; where they differ it reads as **mixed**: a color swatch striped with every color in
use, a dash in a dropdown, a half-lit toggle. Any edit applies to every selected drawing as one
undo step, so picking blue from a mixed swatch turns them all blue. Opening a mixed swatch lists
the colors currently in use first, so unifying onto one of them is a single click. The per-drawing
panels — Fibonacci levels, position sizing, volume-profile rows, the text field — stay with a
single selection.

### Duplicating by dragging

**Ctrl/Cmd+drag** a drawing's body to drag a **copy** away from it — the original stays put, the
copy follows the cursor and is committed when you release, with its quick-settings popup open
(one undo step; **Escape** mid-drag leaves nothing behind). With several drawings selected, the
whole selection is copied at once and stays selected as a group.
Ctrl/Cmd on a **handle** keeps its usual meaning — a strong magnet snap while reshaping.

### Keyboard shortcuts

When a drawing is selected (or hovered), with focus on the chart:

| Action | Shortcut |
|---|---|
| Undo | `Ctrl/Cmd + Z` |
| Redo | `Ctrl/Cmd + Shift + Z` or `Ctrl/Cmd + Y` |
| Copy / Paste / Duplicate | `Ctrl/Cmd + C` / `V` / `D` |
| Delete | `Delete` or `Backspace` |
| Nudge | Arrow keys (1px; `Shift` + arrow = 10px) |
| Cancel placement / measure / clear selection | `Escape` |

Shortcuts stand down while a text field (e.g. a label editor) is focused, so typing is never
hijacked.

Three mouse shortcuts complement these, and need no selection first: **middle-click** a drawing
to delete it, **right-click** while a drawing tool, the ruler, or the eraser is active — placing
or merely armed — to cancel it and return to the pointer (even in stay-in-drawing-mode, and
without opening the chart's context menu for that click; persistent toggles like the magnet and
stay-in-drawing-mode itself are untouched), and **Shift+click** an empty spot to start the
[measure ruler](#the-toolbar) at that point (the magnet still snaps the start).
## Depth: anywhere in the stack

A new drawing starts **just under the price** — the candles read on top of it, the way they read
on top of the indicators — so it behaves like annotation on the chart's background: a zone, a
session band, a shaded area you see *through* the candles rather than across them. From there it
can take **any position in the pane's draw order**: over everything, between two indicators, or
at the very back. (The one exception is a tool whose body *replaces* the series pixels inside its
area — the Magnifier's opaque inset — which starts **above** the whole stack instead, since under
the candles its content would be buried; it can still be reordered afterwards.)

- **From the object tree.** Each pane is one column, read top to bottom as front to back: its
  drawings, its indicators and (in the main pane) the price series, all together. Drag a drawing
  (or a group, which moves as one block) to any slot in that column and the chart repaints in that
  order.
- **From the context menu.** Right-click a drawing row for **Bring to front** / **Send to back** —
  they clear the whole stack, candles and indicators included; a group's row offers the same for
  all of its members at once.
- **From code.** The draw-order key is the drawing's `zIndex`, shared with the pane's series:

```js
chart.drawings.add('box', { anchors }); // a new drawing starts just under the candles
chart.drawings.bringToFront(d.id); // over the whole stack
chart.drawings.sendToBack(d.id); // behind the candles and every indicator
chart.drawings.update(d.id, { zIndex: z }); // an exact slot among the series' keys
```

A drawing under the data stays fully interactive: it still hit-tests, and its selection handles
draw on top, so you can always see and grab what you selected.

The position is part of the drawing, so it is saved with `toJSON()`, restored by `fromJSON()`, and
undoable; the shell also persists the series' own order, so a saved chart comes back stacked as
you left it. Depth needs a renderer that declares the `drawingDepth` capability (the **native
renderer** does); where it is missing, drawings all paint over the data, `zIndex` orders only the
drawings among themselves, and the tree keeps them in one block above the series.

---

## Tool catalogue

**79 built-in tools across 10 groups.** The **Type key** is the string you pass to
`chart.drawings.setTool('…')` or [`chart.drawings.add('…')`](#driving-drawings-from-code). Eraser,
Magnet, Measure, and Stay in drawing mode are toolbar *modes*, not placeable types, so they have no key.
The toolbar gathers these groups under seven buttons: Lines, Fibonacci, Patterns, Measurements,
Shapes, Text and Icons.

### Lines

| Tool | Type key | What it does |
|---|---|---|
| Trend Line | `trendline` | A segment between two points. An optional label follows the line's slope. |
| Horizontal Line | `hline` | A full-width line at one price. |
| Ray | `ray` | A line from a point, extended one way. An optional label follows the line's slope. |
| Extended Line | `extendedline` | A line through two points, extended both ways. An optional label follows the line's slope. |
| Vertical Line | `vline` | A full-height line at one time. |
| Horizontal Ray | `hray` | A horizontal line from a point, extended right. |
| Cross Line | `crossline` | A full-width + full-height cross through one point. |
| Info Line | `infoline` | A segment with a readout of its price/%/bar delta. An optional label follows the line's slope. |
| Trend Angle | `trendangle` | A ray with its angle (°) labelled off the horizontal. An optional label follows the line's slope. |

### Channels

| Tool | Type key | What it does |
|---|---|---|
| Parallel Channel | `parallelchannel` | A baseline plus a parallel line offset by a third point; optional fill. |
| Disjoint Channel | `disjointchannel` | Two independent segments forming a channel. |
| Flat Top/Bottom | `flattopbottom` | A sloped baseline with a flat (constant-price) opposite side. |
| Linear Regression | `regressionchannel` | A least-squares line fitted to the closes between two times, with a ±2σ band around it and the fit's R² at its start. It follows the bars: the fit updates as an end is dragged or new bars arrive. |

### Pitchforks

| Tool | Type key | What it does |
|---|---|---|
| Pitchfork | `pitchfork` | Andrews' median line with parallel tines from three pivots. |
| Schiff Pitchfork | `schiffpitchfork` | Pitchfork with the handle origin shifted in price only. |
| Modified Schiff Pitchfork | `modifiedschiffpitchfork` | Pitchfork with the origin at the full pivot midpoint. |
| Inside Pitchfork | `insidepitchfork` | Pitchfork median anchored inside the pivots. |

### Shapes

| Tool | Type key | What it does |
|---|---|---|
| Rectangle | `box` | An axis-aligned filled box. Drag a corner handle to resize both sides, or the handle in the middle of a side to move that side alone. Its settings can switch on a **Midline**, a line halfway between the top and the bottom on screen (a range's 50% level), broken where the box's label sits, with its own color (the border color until you pick one) and style (dashed by default). From code: `chart.drawings.add('box', { anchors, props: { midline: true } })`, with optional `midColor` and `midStyle` (`'solid'`, `'dashed'` or `'dotted'`). |
| Arrow | `arrow` | A straight line with an arrow at the end by default. |
| Ellipse | `ellipse` | A data-space ellipse in a bounding box. |
| Triangle | `triangle` | A three-point filled triangle. |
| Polyline | `polyline` | A multi-point connected path (finish on Enter/double-click). |
| Brush | `freehand` | A freehand stroke captured from the drag path. |
| Highlighter | `highlighter` | A wide, translucent freehand stroke, like a marker over text. Its settings are a color and a width. |
| Circle | `circle` | A true pixel circle (round at any zoom) from center + edge. |
| Rotated Rectangle | `rotatedrect` | A box rotated to a baseline plus a width. |
| Path | `path` | A multi-point path with an arrow at the end by default. |
| Arc | `arc` | A half-ellipse dome over a chord. |
| Curve | `curve` | A quadratic Bézier curve with an off-curve control point. |
| Arrow Mark Up | `arrowmarkup` | A fixed-size up-arrow marker stamped at a point (green). |
| Arrow Mark Down | `arrowmarkdown` | A fixed-size down-arrow marker stamped at a point (red). |

### Annotations

| Tool | Type key | What it does |
|---|---|---|
| Text | `text` | A free text label pinned to a point. |
| Callout | `callout` | A text box with a leader pointing at a target. |
| Note | `note` | Free text on a small rounded plate. |
| Price Note | `pricenote` | A draggable box + leader that shows the pinned point's price. |
| Comment | `comment` | A rounded speech balloon pointing at a target. |
| Price Label | `pricelabel` | A pinned tag that auto-renders the price at its anchor. |
| Signpost | `signpost` | A sign plate on a pole rising from a pinned level. |

### Stamps

| Tool | Type key | What it does |
|---|---|---|
| Flag | `flagmark` | A flag glyph stamped at a point (size + glyph editable). |
| Icon | `iconstamp` | A unicode icon stamp; the glyph is chosen from a picker. |

### Fibonacci & Gann

| Tool | Type key | What it does |
|---|---|---|
| Fib Retracement | `fibretracement` | Horizontal retracement levels between two points. The settings panel offers three level sets: **Classic** (the standard pullback ratios from the second point), **Extension** (measured from the first point, projecting targets past the second) and **OTE** (the 0.62–0.79 entry zone, equilibrium at 0.5, and targets beyond the swing). Every set lists the whole ladder of levels, the unused ones off. |
| Fib Extension | `fibextension` | Extension levels projected from two points. Like the retracement, its levels can extend to the chart's edge and show their ratio, price, both or neither, on either side. |
| Trend-Based Fib Extension | `fibextensiontrend` | Extension levels from a three-point move. |
| Fib Fan | `fibfan` | Fan of rays at the Fibonacci ratios. |
| Fib Time Zones | `fibtimezones` | Vertical lines at Fibonacci time intervals. |
| Fib Channel | `fibchannel` | Parallel Fibonacci levels along a sloped baseline. |
| Fib Speed Resistance Fan | `fibspeedfan` | Price + time rays subdividing a box at the ratios. |
| Trend-Based Fib Time | `trendfibtime` | Vertical Fibonacci-time lines from a three-point move. |
| Fib Circles | `fibcircles` | Concentric circles at the Fibonacci ratios. |
| Fib Speed Resistance Arcs | `fibarcs` | Concentric semicircle arcs from a pivot. |
| Fib Wedge | `fibwedge` | Fibonacci arcs between two rays from an apex. |
| Fib Spiral | `fibspiral` | A golden (φ) spiral. |
| Gann Fan | `gannfan` | A fan of Gann angles from a point. |
| Gann Box | `gannbox` | A box gridded at Gann ratios. |
| Gann Square | `gannsquare` | A Gann grid + angle fan + concentric arcs over a box. |
| Dedekind Tessellation | `dedekind` | Modular-group tiling of a user-defined time×price range (semicircles + verticals). Density via max curvature. |
| Sonic | `sonic` | Mach-1 wavefront figure: circles sized from a user-drawn diameter, piled into a perpendicular shock wall. Per-circle colors in the settings panel. |
| Supersonic | `supersonic` | Mach cone (M>1): same diameter-sized first circle, with a conical envelope. Mach number is adjustable. Per-circle colors in the settings panel. |
| Golden Sonic | `goldensonic` | Sonic Mach figure whose circle radii follow Fibonacci ratios (including under 1: 0.236…0.786, then 1, φ, φ², …). |
| Golden Supersonic | `goldensupersonic` | Supersonic Mach cone with the same Fibonacci radii (under-1 through extensions). |

### Price Action

Placed with one click on a candle, these tools read the chart's own candles: they find their
zone or level, follow price as new candles arrive, and stop at the event you pick in the settings
panel, marking where it happened.

| Tool | Type key | What it does |
|---|---|---|
| Fair Value Gap | `fairvaluegap` | Click the middle candle of three whose outer candles leave a gap (or a candle near it). The gap runs right until price tests it, reaches its halfway line or fills it, and a dot marks where. Set to flip, a filled gap that price then closes through carries on the other way. |
| Order Block | `orderblock` | Click the candle: a down-close candle marks a bullish (demand) block, an up-close one a bearish (supply) block, over its body or its full range. It runs right until price tests it, reaches its halfway line or closes through it; a broken block can carry on as a breaker, the other way, until price returns to it. |
| Liquidity | `liquidity` | Click near a candle's high for the liquidity resting above it, or near its low for the liquidity below. The level runs right until price sweeps it (a wick through that closes back inside) or breaks it (a close beyond), and a cross marks the sweep. |

### Patterns

| Tool | Type key | What it does |
|---|---|---|
| XABCD Pattern | `xabcd` | A 5-point labelled pattern with leg ratios. |
| ABCD Pattern | `abcd` | A 4-point ABCD pattern. |
| Elliott Impulse Wave (1-5) | `elliottimpulse` | A 5-wave impulse labelled 1–5. |
| Elliott Correction Wave (ABC) | `elliottcorrection` | A 3-wave correction labelled A–B–C. |
| Head & Shoulders | `headshoulders` | A labelled head-and-shoulders with a neckline. |
| Gartley | `gartley` | Harmonic pattern; legs validated against Gartley's Fib bands. |
| Bat | `bat` | Harmonic pattern validated against Bat ratios. |
| Butterfly | `butterfly` | Harmonic pattern validated against Butterfly ratios. |
| Crab | `crab` | Harmonic pattern validated against Crab ratios. |
| Shark | `shark` | Harmonic pattern validated against Shark ratios. |
| Cypher | `cypher` | Harmonic pattern validated against Cypher's (non-adjacent) ratios. |

The harmonic patterns (Gartley…Cypher) draw a **✓/✗ badge** and color each leg ratio green/red by
whether it falls in that pattern's ideal Fibonacci band.

### Forecast & Measure

| Tool | Type key | What it does |
|---|---|---|
| Date & Price Range | `datepricerange` | A box reporting the time span + price/% change it covers. |
| Long/Short Position | `position` | An entry/stop/target box: click the entry, then drag in the profit direction (up for a long, down for a short). Shows risk:reward, percentages, the amount lost at the stop, and position size from your risk % and account balance (size is editable and back-solves the risk %). Once a candle inside the box reaches the entry, the box follows the trade: the stretch price has covered since the fill is shaded darker, a dashed line runs from the fill to the current price, and the header shows the open profit or loss; when the target or stop is hit, both stop at that candle and the header reads **Target hit** or **Stopped** (a candle reaching both counts as stopped). **Show trade progress** turns this off. The settings panel has a long/short switch (mirrors the levels across the entry), exact level values in price or points, and per-label display toggles; zone colors and label styling sit on the quick bar. |
| Magnifier | `magnifier` | A press-drag-release rectangle whose interior shows the same market at a **lower timeframe**, rendered in the chart's own price style *and colors* (candles, bars, line, area, Heikin Ashi; line with markers and step line show as a line, columns as an area; custom chart types fall back to candles) at true time/price positions. The timeframe chip on the rectangle's bottom-left corner is a dropdown — click it to switch — and the same pick leads the quick bar, beside the up/down color overrides and the border style; **Auto** subdivides the chart's timeframe, and both pickers offer only timeframes below the chart's own. The finer bars load in the background and follow live data; when the chart is already at the finest timeframe, or the area needs more bars than the tool will fetch, a notice inside the rectangle says so. Needs a market with a ranged data source (offline `data` arrays have nothing to fetch). |
| Anchored VWAP | `anchoredvwap` | Click a bar: the volume-weighted average price accumulates from it across every bar to its right, with ±σ bands and a fill between them. It follows the bars: the curve updates as the anchor is dragged or new bars arrive. |
| Fixed Range Volume Profile | `fixedrangevp` | Two times bound a range, and the volume of its bars is bucketed into equal price rows: a histogram with its point of control, its value area high and low, and optional developing levels. An estimate from the chart's own bars, updated as an end is dragged or new bars arrive. |

In the toolbar, the Measurements button lists the last two under **Volume**.

---

## Custom tools

The catalogue above is what Vela ships. An app or a plugin can register drawing tools of its
own, without forking Vela:

```js
import { defineDrawing } from '@luxalgo/vela/plugin';

defineDrawing({
    type: 'acme.cross',     // the type key: namespace it
    label: 'Cross',
    anchors: 1,
    shapes: (c) => (c.points[0] ? [{ kind: 'marker', at: c.points[0], shape: 'cross', size: 14 }] : []),
});
```

- **A custom tool behaves like a built-in one.** It sits in the toolbar, in a built-in group or
  in a group of its own, and it places, edits, undoes, copies and saves the same way. A tool
  can also compute from the chart's bars, add handles of its own, define its settings, and
  name parts that react to the pointer.
- **Its type key works wherever a built-in key does:** `setTool`, `add`, the `drawings` option's
  `tools` and `groups`, favorites, remembered settings and saved styles.
- **Register it before or after the chart is built.** A chart's toolbar follows the tools that
  are registered, and the chart raises `drawing:types` when they change.
- **A drawing outlives its tool.** When a saved document holds a drawing whose tool is not
  registered on the page, the chart keeps it as a placeholder: a dashed outline of its points
  that you can select, move and delete. `toJSON()` saves it back exactly as it was, and it
  becomes the real drawing as soon as its tool is registered.

The reference for writing a tool is
[Drawing tools — `defineDrawing`](../contributing/plugin-sdk.md#drawing-tools--definedrawing) in
the plugin SDK.

---

## Driving drawings from code

Every chart exposes a `chart.drawings` control surface (a sibling of `chart.renderer` and
`chart.data`). It is chainable, and the model is **core-owned** — so reading/serializing/undo work
even on a renderer that can't paint drawings.

```js
import { Vela } from '@luxalgo/vela';

const chart = new Vela('#chart', { data: bars });
await chart.ready();

// Arm a tool so the next clicks place it:
chart.drawings.setTool('trendline');

// …or place one directly (no clicking):
const d = chart.drawings.add('trendline', {
    paneId: 'price',
    anchors: [
        { time: bars[10].time, price: bars[10].low },
        { time: bars[40].time, price: bars[40].high },
    ],
});

chart.drawings.update(d.id, { style: { lineColor: '#ff9800', lineWidth: 2 } });
chart.drawings.lock(d.id);          // make it non-interactive
chart.drawings.showToolbar(false);  // hide the toolbar (drawings still work from code)
```

See the [`chart.drawings` reference](./api-reference.md#chartdrawings--the-drawings-control-surface) for the full
method list and which methods are gated by renderer support.

---

## Tool and mode state from code

The armed tool, the magnet, stay-in-drawing-mode, and the measure/eraser modes are all
readable and drivable programmatically — the seam an external toolbar (e.g. a multi-chart
workspace's shared bar) builds on:

```js
chart.drawings.getTool();               // 'trendline' | … | null (select/idle)
chart.drawings.setSnapMode('strong');   // magnet: 'off' | 'weak' | 'strong'
chart.drawings.getSnapMode();
chart.drawings.setStayMode(true);       // keep the tool armed after each placement
chart.drawings.getStayMode();
chart.drawings.setMode('measure');      // 'measure' | 'eraser' | null (none)
chart.drawings.getMode();

// Follow every change, whatever its source (in-chart toolbar, keyboard, code):
chart.on('drawing:tool', ({ type }) => { /* armed tool changed; null = pointer */ });
chart.on('drawing:snap', ({ mode }) => { /* magnet mode changed */ });
chart.on('drawing:stay', ({ on }) => { /* stay-in-drawing-mode changed */ });
chart.on('drawing:mode', ({ mode }) => { /* measure/eraser entered or left */ });
chart.on('drawing:types', () => { /* a tool was registered, replaced or unregistered */ });
```

The renderer keeps owning the mutual exclusion — arming a tool exits measure/eraser
(and vice versa), and the outcome always lands on the events, so an external UI only
ever mirrors. One-shot tools disarm themselves after placing (back to `null` on
`drawing:tool`) unless stay-in-drawing-mode is on; the brush family always stays armed.
`drawing:types` tells a toolbar of your own to rebuild its tool list: read it with
`drawingTypes()` from `@luxalgo/vela/plugin`, which returns every registered tool with its
label, icon and group, [custom tools](#custom-tools) included.

## Values, readouts, hover and click

A drawing can give something back to your app: its price at a time, the values it reports,
and what the pointer does on it.

```js
// The line's price at a time: null past its ends, and for a tool that reports no value.
const level = chart.drawings.valueAt(line.id, Date.now());
if (level != null) alerts.check(level);

chart.drawings.readout(line.id);   // [{ label, value, key?, color? }]: the rows the data window lists
chart.drawings.at(240, 120);       // { id, part } under a plot pixel, or null
chart.drawings.hovered();          // { id, part } under the pointer, or null

// More for the magnet to snap to: a point, a price level, or a time.
const removeSource = chart.drawings.addSnapSource(({ price }) => [{ price: Math.round(price / 100) * 100 }, { price: vwap }]);

chart.on('drawing:hover', ({ id, part }) => { /* id is null when the pointer leaves the drawings */ });
chart.on('drawing:click', ({ id, part, time, price }) => { /* a press and release on a drawing, without a drag */ });
```

- **`valueAt`** is what an alert on a drawing compares the price with. The trend line, the ray,
  the extended line, the horizontal line and the horizontal ray report their level; a line
  that extends reports it past its points too. A [custom tool](#custom-tools) reports
  whatever its definition returns. Every other built-in tool returns `null`.
- **`readout`** returns the values a tool reports. No built-in tool reports any today; a custom
  tool's rows also show in the data window, one group per drawing, after the indicators.
- **`addSnapSource`** adds magnet targets from your app: an indicator's values, round prices,
  a session's open. A target takes the point only from within a few pixels of the pointer, in
  weak and strong mode alike, and only when it is nearer than the candle point. A price level
  snaps the price and leaves the time to the candle. With the magnet off nothing snaps. A
  custom tool can offer its own points and levels the same way.
- **`part`** names the part of the drawing under the pointer, for a tool that names its parts
  (a level, a label); it is `null` over a plain body and for every built-in tool.

### Following a drag on another chart

`drawing:dragging` reports a drag while it lasts, so another chart can follow it live instead
of jumping on the release:

```js
// `source` and `mirror` hold the same drawings, with the same ids (map them if they differ).
source.on('drawing:dragging', ({ docs }) => mirror.drawings.setExternalDrag(docs));
```

- **`docs`** holds the shapes of the drawings being moved or reshaped, at most once per frame
  and only when one changed. It is `null` once the drag ends: after the `drawing:edited` that
  saves it on release, or alone when Escape cancels it. A click and a drag that copies report
  nothing.
- **`setExternalDrag`** only changes what the chart shows: no undo step, no event, nothing
  saved. `null` puts the drawings back, and the next change to the chart's drawings (the
  released edit reaching it) takes over. `VelaWorkspace` does this for you between charts
  whose drawings are linked.

## Favorite tools

```js
chart.drawings.favorites();                     // ['trendline', 'box'] — starred, in star order
chart.drawings.isFavorite('trendline');         // true
chart.drawings.setFavorite('ray', true);        // star / unstar one type
chart.drawings.setFavorites(['ray', 'box', 'acme.spiral']);  // replace the whole set

chart.on('drawing:favorites', ({ favorites }) => { /* the set changed (star click or code) */ });
```

The shell persists the set with its other state when `persist` is enabled, and restores it on
the next load. `setFavorites` leaves out a type that is not registered and stars it once it
is: a [custom tool](#custom-tools) registered after the restore still comes back starred.

## Persistence, undo & clipboard

- **Save / restore.** `chart.drawings.toJSON()` returns a versioned `DrawingsDocument`; pass it
  back to `chart.drawings.fromJSON(doc)` to restore. The restore path is lenient with untrusted
  input — malformed entries are dropped, never thrown. A drawing with a point whose time or price
  is not a finite number (`NaN`, `Infinity`) counts as malformed. A drawing whose type is not registered on
  the page is **kept**, as a [placeholder](#custom-tools) that saves back unchanged, so a
  document survives a page that lacks one of its tools. Drawings are **not** auto-persisted;
  storing the document is up to your app.
- **Tool settings.** Each tool remembers how its last drawing was styled: its colors, widths, text
  styling (never the words) and its own settings, such as a Fib's levels or a position's account
  size. The next drawing of that type starts from them, whether you style one drawing or several
  at once. `chart.drawings.toolDefaults()` returns them as plain JSON and `setToolDefaults()`
  restores them; the workspace and widget save them in their state document, together with the
  magnet and stay-in-drawing-mode, so a reload keeps them. `resetToolDefaults(type)` sends a tool
  back to its factory look. `setToolDefaults()` keeps the settings of a tool that is not
  registered, for when it is.
- **Saved styles.** `chart.drawings.toolTemplates()` returns every tool's saved styles and
  `setToolTemplates()` replaces them, and `drawing:templates` follows changes. A style keeps the
  same settings as a tool's remembered ones, plus the words of the drawing it was saved from
  (`settings.text.value`) when it had any. The workspace and widget keep them with the other tool
  settings. The styles of a tool that is not registered are kept too.
- **Timeframes.** A drawing's `showOn` lists the timeframe bands it shows on (`'s'`, `'1'`, `'5'`,
  `'15'`, `'60'`, `'240'`, `'D'`, `'W'`, `'M'`); a chart on any other timeframe — a custom one
  counts as the band below it — hides it. Leave it unset to show the drawing everywhere.
- **Undo / redo.** `chart.drawings.undo()` / `redo()` (and `canUndo()` / `canRedo()`) walk a
  snapshot history. A multi-target action (multi-drag, multi-delete, duplicate, paste) is one
  undo step.
- **Clipboard.** `copyToClipboard(ids)` + `paste()`, or `duplicate(ids)` / `clone(id)`, mint fresh
  copies (new ids) and select them — an in-memory, per-chart clipboard. On the chart, the
  popup's overflow menu, **Ctrl/Cmd+D**, and a **Ctrl/Cmd+drag** of the body do the same.
- **Remove everything.** `chart.drawings.clear()` deletes every drawing, locked ones included,
  as one undo step.

### Drawings per symbol

By default a chart keeps its drawings when its symbol changes: a trend line drawn on one
instrument stays at the same prices on the next. Set `clearOnSymbolChange` to make the drawings
belong to the symbol instead:

```js
new Vela('#chart', { symbol: 'AAPL', drawings: { clearOnSymbolChange: true } });
// or on a live chart:
chart.drawings.setClearOnSymbolChange(true);
```

- **A switch to another symbol removes every drawing.** A timeframe or session change keeps
  them.
- **They go as the switch starts**, before the new bars load, so they never sit on the new
  instrument's prices. The removal clears the undo history and raises one
  `drawing:replaced` (`cause: 'symbol'`) in place of a `drawing:removed` per drawing, the way
  `fromJSON` replaces a document: the user removed nothing.
- **A restored state keeps its drawings.** `applyState()` and a `persist` boot put back the
  document's drawings together with its symbol.

Vela itself stores nothing per symbol: with the option on and no store, a symbol's drawings are
gone once you leave it. To bring them back, keep one document per symbol in your app:

```js
const bySymbol = new Map();
const save = () => bySymbol.set(chart.market.symbol, chart.drawings.toJSON());
for (const ev of ['drawing:created', 'drawing:edited', 'drawing:removed', 'drawing:history']) chart.on(ev, save);
chart.on('market:changed', ({ symbol }) => chart.drawings.fromJSON(bySymbol.get(symbol)));
```

Save on the drawing events, not on `market:changed`: by then the old symbol's drawings are
already removed. `drawing:history` is the event of an undo or a redo, which raises none of the
other three. Do not save on `drawing:replaced` with `cause: 'symbol'`: the chart is empty then
because the new symbol's drawings are still to come.

---

## Renderer support

Interactive drawing requires a renderer that declares the `userDrawings` capability — the **native
renderer** does; a minimal custom adapter may not. When unsupported,
`chart.drawings.supported` is `false`, the interactive methods warn and no-op, **but** the
core-owned methods (`all`, `update`, `remove`, `toJSON`/`fromJSON`, `undo`/`redo`) still work, so a
document round-trips even without an on-chart toolbar. Placing a drawing (`add`) is interactive and
returns `null` there; restore drawings with `fromJSON` instead.

The methods that [give something back](#values-readouts-hover-and-click) do not warn there, and
answer with what the model alone knows:

- `valueAt` reads a line straight in time and price, and has nothing a tool computes from the
  chart's bars. `readout` returns the rows a tool reports without them.
- `at` and `hovered` return `null`, and `drawing:hover` and `drawing:click` never fire.
- `addSnapSource` keeps the source, and nothing asks it.

A custom renderer shows [custom tools](#custom-tools) once it paints their shapes: see
[Adding a renderer](../contributing/adding-a-renderer.md#user-drawings-interactive).

> **Stability:** the drawing-tools API is young and may change before a 1.0 release. The persisted
> `DrawingsDocument` is versioned and migrated forward.
