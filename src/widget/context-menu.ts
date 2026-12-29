// Chart context menu — right-click on the chart area. Items depend on the zone
// (price axis / time axis / chart body) and current renderer feature states; the menu
// itself is the kit ContextMenu, opened at the pointer.
import type { Vela } from '../Vela';
import type { SerializedDrawing } from '../core/drawings';
import { textOf } from '../core/i18n/text';
import type { MenuItemDescriptor } from '@luxalgo/vela-ui/dropdown-menu';
import { ContextMenu } from '@luxalgo/vela-ui/context-menu';
import { drawingActions, widgetActions, type ContextMenuPointer, type WidgetContext } from './contributions';
import {
    DRAWING_ACTION_PREFIX,
    bodyItems,
    composeMenu,
    drawingMenuActions,
    drawingMenuItems,
    invertWrite,
    paneScaleAt,
    priceAxisItems,
    priceOnlyState,
    scaleChoiceOf,
    scaleWrites,
    settingsSectionOf,
    timeAxisItems,
    type ContributedRow,
    type PaneScaleInfo,
    type ScaleChoice,
    type Zone,
} from './context-menu-model';
import { resolveTimezone } from './timezones';

/** Approximate chrome insets used only to classify the right-clicked zone. */
const PRICE_AXIS_W = 60;
const TIME_AXIS_H = 26;

const OFF_PLOT: ContextMenuPointer = { price: null, time: null, paneKind: null, paneId: null };

export interface ContextMenuCallbacks {
    /** Reset the view (all history, autoscale back on). */
    resetView: () => void;
    /** The display-timezone choice the host holds — a zone or the exchange rule (the time-axis menu checks it). */
    timezone?: () => string;
    /** Switch the display timezone through the host, so its own chrome follows. */
    setTimezone?: (zone: string) => void;
    /** Live widget context for contributed `context:*` actions. */
    getContext?: () => WidgetContext;
}

export class ChartContextMenu {
    private readonly menu: ContextMenu;
    private readonly host: HTMLElement;
    private chart: Vela | null = null;
    private offCrosshair: (() => void) | null = null;
    /** The bound chart's latest crosshair report — a right-click always follows a pointer
     *  move to its spot, so this is where it landed. */
    private crosshair: ContextMenuPointer = OFF_PLOT;
    /** {@link crosshair} as it stood when the menu opened: the pointer moves on through the
     *  menu before a row is picked, and `run` must see the right-clicked spot. */
    private pointer: ContextMenuPointer = OFF_PLOT;
    private lastZone: Zone = 'body';
    /** The pane whose scale the open price-axis menu targets (null ⇒ the main scale). */
    private lastPane: PaneScaleInfo | null = null;
    /** The drawing under the pointer when the menu opened on the chart body: the one its
     *  drawing rows act on. Kept by id, as an edit replaces the drawing's record. */
    private drawingId: string | null = null;
    /** The rows for this right-click, read from where it landed. */
    private readonly itemsAt = (e: MouseEvent | PointerEvent): readonly MenuItemDescriptor[] | null => {
        e.preventDefault();
        if (!this.chart) return null;
        this.pointer = this.crosshair;
        this.lastZone = this.zoneOf(e);
        this.lastPane = this.lastZone === 'price-axis' ? this.paneAt(e) : null;
        const drawings = this.chart.drawings;
        this.drawingId = this.lastZone === 'body' && drawings.supported ? (drawings.hovered()?.id ?? null) : null;
        return this.itemsFor(this.lastZone);
    };

    constructor(host: HTMLElement, private readonly cbs: ContextMenuCallbacks) {
        this.host = host;
        this.menu = new ContextMenu({
            target: host,
            items: this.itemsAt,
            // A long press on the chart is its touch crosshair.
            longPress: false,
            iconBadges: true,
            onSelect: (id) => this.run(id),
        });
    }

    /** (Re)bind to a chart instance — called after every widget rebuild. */
    onChart(chart: Vela): void {
        this.offCrosshair?.();
        this.chart = chart;
        this.crosshair = OFF_PLOT;
        this.offCrosshair = chart.renderer.onCrosshairMove((e) => {
            this.crosshair = { price: e.price, time: e.time, paneKind: e.paneKind ?? null, paneId: e.paneId ?? null };
        });
    }

    destroy(): void {
        this.offCrosshair?.();
        this.offCrosshair = null;
        this.menu.destroy();
    }

    private zoneOf(e: MouseEvent): Zone {
        const rect = this.host.getBoundingClientRect();
        if (e.clientX - rect.left > rect.width - this.scaleGutter()) return 'price-axis';
        if (e.clientY - rect.top > rect.height - TIME_AXIS_H) return 'time-axis';
        return 'body';
    }

    /** Everything right of the data area, as the renderer publishes it on the host: the price
     *  scale, the extra scale columns and the layers' side strips. */
    private scaleGutter(): number {
        const published = this.host.ownerDocument?.defaultView?.getComputedStyle(this.host).getPropertyValue('--vela-scale-gutter');
        return Number.parseFloat(published ?? '') || PRICE_AXIS_W;
    }

    /** The pane under the pointer, so every pane's price scale has its own menu. */
    private paneAt(e: MouseEvent): PaneScaleInfo | null {
        const panes = this.chart?.renderer.get('paneScales');
        if (!Array.isArray(panes)) return null;
        return paneScaleAt(panes as PaneScaleInfo[], e.clientY - this.host.getBoundingClientRect().top);
    }

    private flag(feature: string): boolean {
        return Boolean(this.chart?.renderer.get(feature));
    }

    /** A fresh widget context carrying the pointer captured at open. Copied by property
     *  descriptor: the context's getters must stay LIVE, and a spread would freeze them. */
    private context(): WidgetContext | undefined {
        const ctx = this.cbs.getContext?.();
        if (!ctx) return undefined;
        return Object.create(Object.getPrototypeOf(ctx) as object | null, {
            ...Object.getOwnPropertyDescriptors(ctx),
            pointer: { value: this.pointer, enumerable: true },
        }) as WidgetContext;
    }

    private contributed(zone: Zone, iconic: boolean): ContributedRow[] {
        return widgetActions(`context:${zone}`, this.context()).map((a) => ({
            item: { id: `action:${a.id}`, label: textOf(this.chart?.i18n, a.label), ...(iconic && a.icon ? { icon: a.icon } : {}) },
            order: a.order,
        }));
    }

    /** The drawing the open menu is about, as it is now. */
    private drawing(): SerializedDrawing | undefined {
        const id = this.drawingId;
        return id == null ? undefined : this.chart?.drawings.all().find((d) => d.id === id);
    }

    private itemsFor(zone: Zone): MenuItemDescriptor[] {
        const builtins = this.builtinItems(zone);
        // A drawing action runs on the shell's context: without one its row would do nothing.
        const leading = this.cbs.getContext ? drawingMenuItems(drawingActions(), this.drawing(), this.chart?.i18n) : [];
        // A contributed row takes its zone's look: one icon in an icon-free menu (the axis
        // menus, all checkmarks) would push every label right of an empty icon column.
        return composeMenu(zone, builtins, this.contributed(zone, builtins.some((i) => i.icon)), leading);
    }

    private builtinItems(zone: Zone): MenuItemDescriptor[] {
        const chart = this.chart;
        if (zone === 'price-axis') {
            const pane = this.lastPane;
            return priceAxisItems({
                auto: this.chart?.renderer.get('autoScale') !== false,
                priceOnly: priceOnlyState(pane, this.flag('scalePriceOnly')),
                invert: pane ? pane.invert : this.flag('invertScale'),
                choice: scaleChoiceOf(pane ?? { mode: String(this.chart?.renderer.get('scaleMode') ?? 'price'), log: this.flag('logScale') }),
                axisLabels: this.flag('axisLabels'),
                priceLabel: this.flag('priceLabel'),
                countdown: this.flag('countdown'),
                indicatorValueLabels: this.flag('indicatorValueLabels'),
                indicatorNameLabels: this.flag('indicatorNameLabels'),
                bidAskLabels: this.flag('bidAskLabels'),
                bidAskLines: this.flag('bidAskLines'),
                priceLine: this.flag('currentPriceLine'),
            }, this.chart?.i18n);
        }
        if (zone === 'time-axis') {
            return timeAxisItems(this.cbs.timezone?.() ?? String(this.chart?.renderer.get('timezone') ?? 'Etc/UTC'), chart?.i18n);
        }
        return bodyItems(
            {
                drawings: chart?.drawings.supported ? chart.drawings.all().length : 0,
                indicators: chart?.indicators().length ?? 0,
            },
            chart?.i18n,
        );
    }

    private run(id: string): void {
        const chart = this.chart;
        if (!chart) return;
        if (id.startsWith(DRAWING_ACTION_PREFIX)) {
            const ctx = this.context();
            const drawing = this.drawing();
            if (ctx && drawing) drawingMenuActions(drawingActions(), drawing).find((a) => a.id === id.slice(DRAWING_ACTION_PREFIX.length))?.run(ctx, drawing);
            return;
        }
        if (id.startsWith('action:')) {
            const ctx = this.context();
            if (ctx) widgetActions(`context:${this.lastZone}`, ctx).find((a) => a.id === id.slice('action:'.length))?.run(ctx);
            return;
        }
        if (id.startsWith('toggle:')) {
            const feature = id.slice('toggle:'.length);
            chart.renderer.set(feature, !this.flag(feature));
        } else if (id.startsWith('scale:')) {
            for (const [feature, value] of scaleWrites(id.slice('scale:'.length) as ScaleChoice, this.lastPane)) chart.renderer.set(feature, value);
        } else if (id.startsWith('tz:')) {
            const zone = id.slice('tz:'.length);
            if (this.cbs.setTimezone) this.cbs.setTimezone(zone);
            // No host to hold (and resolve) the rule: the renderer only understands a real zone.
            else chart.renderer.set('timezone', resolveTimezone(zone, undefined));
        } else if (id === 'auto') {
            chart.renderer.set('autoScale', chart.renderer.get('autoScale') === false);
        } else if (id === 'price-only') {
            chart.renderer.set('scalePriceOnly', !this.flag('scalePriceOnly'));
        } else if (id === 'invert') {
            const pane = this.lastPane;
            const [feature, value] = invertWrite(!(pane ? pane.invert : this.flag('invertScale')), pane);
            chart.renderer.set(feature, value);
        } else if (id.startsWith('settings')) {
            chart.renderer.openSettings(settingsSectionOf(id));
        } else if (id === 'reset-view') {
            this.cbs.resetView();
        } else if (id === 'remove-drawings') {
            if (chart.drawings.supported) for (const d of chart.drawings.all()) chart.drawings.remove(d.id);
        } else if (id === 'remove-indicators') {
            for (const handle of chart.indicators()) handle.remove();
        }
    }
}
