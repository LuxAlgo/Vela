// @vitest-environment jsdom
// A host may open an indicator's settings itself (`setSettingsOpener`): it is asked from
// every way the legend opens them, and the built-in dialog opens only when it declines.
// jsdom has no layout; the surface a host opens is proven in the browser.
import { describe, it, expect, afterEach } from 'vitest';
import { InputsUI } from '../src/renderers/shared/InputsUI';
import { DARK_THEME } from '../src/core/theme';
import type { InputSchema } from '../src/core/model';

let ui: InputsUI | null = null;
afterEach(() => {
    ui?.destroy();
    ui = null;
    document.body.replaceChildren();
});

const LENGTH: InputSchema = { key: 'length', title: 'Length', type: 'int', defval: 20 };

function setup(): { ui: InputsUI; container: HTMLElement; gear: HTMLElement } {
    const container = document.createElement('div');
    document.body.appendChild(container);
    ui = new InputsUI(container, DARK_THEME, () => ({ top: 0, height: 300, rightAxis: 60 }));
    ui.upsert('ema', 'EMA', [LENGTH], { length: 20 }, 'price');
    return { ui, container, gear: container.querySelector<HTMLElement>('[data-vela-ctl="settings"]')! };
}

/** Whether the built-in settings dialog was built. */
const dialogOpen = (): boolean => document.querySelector('.vela-ind-dialog') !== null;

describe('a host opener of indicator settings', () => {
    it('refreshes an open form on replacement and uses the new inputs as its Cancel baseline', () => {
        const { ui, gear } = setup();
        const changes: string[] = [];
        ui.setOnChange(({ key }) => changes.push(key));
        gear.click();
        ui.setValues('ema', { length: 42 }, undefined, 'replace');
        expect(document.querySelector<HTMLInputElement>('.vela-ind-dialog input')!.value).toBe('42');
        const cancel = [...document.querySelectorAll<HTMLButtonElement>('.vela-ind-dialog button')].find((b) => b.textContent === 'Cancel')!;
        cancel.click();
        expect(changes).toEqual([]);
        expect(dialogOpen()).toBe(false);
    });

    it('is asked by the gear, a double-click on the row and the programmatic open', () => {
        const { ui, gear, container } = setup();
        const asked: string[] = [];
        ui.setSettingsOpener((id) => {
            asked.push(id);
            return true;
        });
        gear.click();
        container.querySelector<HTMLElement>('[data-vela-pane="price"] > div')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        ui.openSettingsFor('ema');
        ui.openSettingsFor('missing'); // an unknown id asks nobody
        expect(asked).toEqual(['ema', 'ema', 'ema']);
        expect(dialogOpen()).toBe(false); // the host showed its own surface each time
    });

    it('leaves the built-in dialog to open when it declines', () => {
        const { ui, gear } = setup();
        let asked = 0;
        ui.setSettingsOpener(() => {
            asked += 1;
            return false;
        });
        gear.click();
        expect(asked).toBe(1);
        expect(dialogOpen()).toBe(true);
    });

    it('is no longer asked once detached', () => {
        const { ui } = setup();
        let asked = 0;
        ui.setSettingsOpener(() => {
            asked += 1;
            return true;
        });
        ui.setSettingsOpener(null);
        ui.openSettingsFor('ema');
        expect(asked).toBe(0);
        expect(dialogOpen()).toBe(true);
    });
});
