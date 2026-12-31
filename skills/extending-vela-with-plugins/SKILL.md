---
name: extending-vela-with-plugins
description: Extends Vela charts through the public plugin SDK (@luxalgo/vela/plugin) - topbar buttons and right-click menu rows (registerWidgetAction), overlays and per-chart behavior (registerWidgetAttachment), docked side panels (registerSidePanel), custom chart types, renderer layers, native indicators, heatmaps (defineHeatmap), custom drawing tools (defineDrawing), legend actions, an indicator's own settings surface (registerIndicatorSettings), drawing actions, saved state and shell defaults. Use when adding a feature, button, menu entry, panel, overlay, chart style, drawing tool or custom indicator settings to a Vela chart or VelaWorkspace, or packaging such features as a plugin, instead of forking Vela or reaching into its DOM.
license: Apache-2.0
---

# Extending Vela with plugins

Everything below comes from `@luxalgo/vela/plugin`. A plugin contributes **descriptors** (data)
and Vela projects them into its chrome; it never edits Vela's DOM.

## Pick the hook

| To add | Hook |
| --- | --- |
| A topbar button, or a row in the chart, price-axis or time-axis right-click menu | `registerWidgetAction` (`target: 'topbar'`, `'context:body'`, `'context:price-axis'`, `'context:time-axis'`) |
| A command at the end of a drawing toolbar group's menu | `registerWidgetAction` (`target: 'drawings'`, `group: '<group id>'`); `registerDrawingGroup({ …, showEmpty: true })` keeps a group of yours on the bar before its first tool |
| An overlay, a gesture, key handling: behavior mounted once per chart app | `registerWidgetAttachment` |
| A docked panel on the right, with its own toggle button | `registerSidePanel` |
| A full-width strip or a rail at the edge | `ctx.dockStrip(el)`, `ctx.dockEdge(el, 'right')` from an action or attachment |
| A new chart style (in the style menu) | `registerChartType` (`supports(facts)` greys it on a symbol it cannot draw) |
| Drawing on the chart canvas, or in a strip beside the price scale | `registerRendererLayer` |
| A computed study without a script | `registerNativeIndicator` |
| A heatmap: values over time and price as colored cells (an order book, liquidation levels) | `defineHeatmap` (`source(ctx)` fills `ctx.grid`; `view.scale` maps values to colors; add it with `chart.addNativeIndicator(type)`) |
| Buttons or badges on legend rows | `registerLegendAction`, `registerLegendCallout` |
| Your own settings surface for an indicator, in place of the built-in dialog | `registerIndicatorSettings` (`when(indicator)`, `open(ctx, indicator)`; it answers the legend gear, a double-click on the row and the object tree's settings entry) |
| A drawing tool the user places from the drawing toolbar | `defineDrawing` (`shapes(ctx)` returns what to paint; the `using-vela-drawing-tools` skill has a full example) |
| A button on a selected drawing's toolbar and settings dialog, or a row in its menus | `registerDrawingAction` (`when(drawing)`, `run(ctx, drawing)`; list `'menu'` in `surfaces` for a row in the toolbar's overflow menu and in the right-click menu over a drawing) |
| State saved with the chart's document | `registerStatePersistence` |
| A default for every shell (the sidebar on) | `registerShellDefaults` |
| A scripting language for every chart | `registerDefaultEngine` |

## Example: a menu row and a panel that follows the symbol

```ts
import { msg, registerIcon, registerSidePanel, registerWidgetAction } from '@luxalgo/vela/plugin';

// Icons are ids; an unknown id draws nothing, so register yours (16×16, currentColor).
registerIcon('acme-journal', '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2"><path d="M4 2.5h8v11H4zM6 5.5h4M6 8h4M6 10.5h2"/></svg>');

const notes: Array<{ symbol: string; price: number }> = [];
let refresh = () => {};

registerWidgetAction({
    id: 'acme.note-price',                 // namespace ids: 'vendor.feature'
    target: 'context:body',
    label: msg('acme.note-price', 'Note this price'),
    icon: 'acme-journal',
    order: -100,                           // lead the menu (built-in rows sit at -30…1000)
    when: (ctx) => ctx.pointer?.paneKind === 'price' && ctx.pointer.price !== null,
    run: (ctx) => {
        notes.push({ symbol: ctx.symbol, price: ctx.pointer!.price! });
        refresh();
        ctx.togglePanel('acme.journal', true);
    },
});

// The panel gets its own toggle button in the topbar's panel group: no extra action needed.
registerSidePanel({
    id: 'acme.journal',
    title: msg('acme.journal', 'Journal'),
    icon: 'acme-journal',
    mount: (ctx, body) => {
        const list = document.createElement('ul');
        body.append(list);
        const render = () => list.replaceChildren(...notes.filter((n) => n.symbol === ctx.symbol).map((n) => Object.assign(document.createElement('li'), { textContent: String(n.price) })));
        refresh = render;
        let offMarket = () => {};
        return {
            // Runs on mount, after a rebuild and on an active-cell change, NOT on a symbol switch:
            // a switch keeps the chart, so follow it through the chart's event.
            onChart: (chart) => {
                offMarket();
                offMarket = chart.on('market:changed', render);
                render();
            },
            destroy: () => {
                offMarket();
                list.remove();
            },
        };
    },
});
```

## Example: your own settings for one indicator

```ts
import { registerIndicatorSettings } from '@luxalgo/vela/plugin';

registerIndicatorSettings({
    id: 'acme.zscore-settings',
    // `nativeType` is a native indicator's type id; a script has none, so gate those on `language`.
    when: (ind) => ind.nativeType === 'acme.zscore',
    open: (ctx, ind) => {
        // The indicator's inputs ARE its settings: read and write them through its handle.
        const handle = () => ctx.chart.indicators().find((h) => h.id === ind.id);
        const panel = document.createElement('dialog');
        const length = Object.assign(document.createElement('input'), { type: 'number', value: String(handle()?.inputValues().length ?? 20) });
        length.addEventListener('change', () => handle()?.setInputs({ length: Number(length.value) }));
        panel.append(length);
        panel.addEventListener('close', () => panel.remove());
        ctx.host.append(panel);
        panel.showModal();
    },
});
```

`open` runs in place of the built-in settings dialog wherever the chrome opens that indicator's
settings: the gear on its legend row, a double-click on the row, the object tree's settings
entry and `chart.renderer.openIndicatorSettings(id)`. Every other indicator keeps the dialog.
The registry is read each time settings open, so this hook needs no `refreshActions()`.

Use `setInputs` to merge edits from individual controls. To load a complete configuration,
call `handle()?.replaceInputs(values)`. It drops unknown keys and resets omitted inputs to
their declared defaults, including colors and widths defined as inputs. Use `{}` to reset all inputs.

## Rules

1. **Register at import time, before charts are built.** A chart built later picks the
   contributions up; after a late registration or an unregistration, call the shell's
   `refreshActions()`. Drawing tools are the exception: a tool registered, replaced or
   unregistered at any time reaches the charts already built, with no call to make.
2. **Read everything from the context you are handed, at the moment you need it.** `ctx.chart`,
   `ctx.symbol` and `ctx.timeframe` are live getters: never keep the chart in a variable of your
   own, since a rebuild or a grid's active cell change replaces it. A symbol or timeframe switch
   keeps the chart: follow it with `chart.on('market:changed', …)`.
3. **Mount kit components on `ctx.host`.** Pass `host: ctx.host` to dialogs, menus and tooltips
   (a select takes it as `list: { host }`); without it they mount outside the chart, unthemed.
4. **Return a disposer** from every `mount`, and keep the disposers `register…` functions return
   if your plugin can be turned off (`registerIcon` has none; an icon stays registered).
5. **Menu rows take the menu's look.** The body menu shows icons; the axis menus are lists of
   checkmarked settings, so a row added there shows without its `icon`.
6. **Use the public API only.** If a feature seems to need Vela internals, look for the seam in
   `docs/contributing/plugin-sdk.md`; layers get everything they draw from `render(args)`.
7. **Text the user reads** goes through `msg('acme.area.key', 'English text')`, both arguments
   string literals, so the shell's language applies. Descriptor labels take the `msg` as is;
   text you render yourself goes through `ctx.i18n.t(message)`, and numbers and dates through
   `ctx.i18n.format`. Register translations with `registerLocale`.

## Check your work

1. Typecheck: descriptors are typed.
2. Build a chart after the registrations and exercise each contribution in the browser: the
   button or row appears (it carries `data-action-id` with your id), the panel opens from its
   button, and the overlay follows a symbol switch. A settings surface opens from the gear on
   the indicator's legend row and from a double-click on the row, and a value changed in it
   shows in `handle.inputValues()`.
3. Destroy the chart and confirm your `destroy` and disposers ran (no leftover elements or
   timers).

## Further reading

- `node_modules/@luxalgo/vela/docs/contributing/plugin-sdk.md`: every hook with its full
  descriptor, heatmaps (`defineHeatmap`: the data grid, the color scale, the look), drawing
  tools (`defineDrawing`), indicator settings surfaces (`registerIndicatorSettings`), the
  right-click menu ranks, layout regions, the sidebar and keyboard bindings.
- `node_modules/@luxalgo/vela/docs/user/workspace.md`: composing the topbar and the sidebar
  from the host.
- The `using-vela-ui-components` skill (shipped with `@luxalgo/vela-ui`) for the components a
  panel or overlay is built from.
