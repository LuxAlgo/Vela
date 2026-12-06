// The icons the AI components draw beyond the kit's own set, on the kit's 16×16 grid at its
// stroke. They join the page-wide registry when a component that draws one is created, never
// at import, and an id a host has already registered keeps the host's drawing.
import { iconMarkup, registerIcon, svg16 } from './icons';

const ICONS: Readonly<Record<string, string>> = {
    'ai-attach': svg16('<path d="M12.7 7.3 7.6 12.4a3 3 0 0 1-4.3-4.3l5.4-5.4a2 2 0 0 1 2.9 2.9L6.3 10.9a1 1 0 0 1-1.5-1.5l4.8-4.8"/>'),
    'ai-stop': svg16('<rect x="4" y="4" width="8" height="8" rx="1.6" fill="currentColor" stroke="none"/>'),
    'ai-thinking': svg16('<path d="M5.7 10.4a4.3 4.3 0 1 1 4.6 0v1.4H5.7z"/><path d="M6.5 14h3"/><path d="M8 7.2v2.4"/>'),
    'ai-tool': svg16('<path d="M10.4 2.2a3.3 3.3 0 0 0-3.8 4.4L2.5 10.7a1.45 1.45 0 0 0 2.05 2.05l4.1-4.1a3.3 3.3 0 0 0 4.4-3.8L11 6.9 9.3 5.2z"/>'),
    'ai-globe': svg16('<circle cx="8" cy="8" r="6.2"/><path d="M1.8 8h12.4"/><path d="M8 1.8c2.1 2.1 2.1 10.3 0 12.4"/><path d="M8 1.8c-2.1 2.1-2.1 10.3 0 12.4"/>'),
    'ai-file': svg16('<path d="M4.2 1.8h4.9l3.1 3.1v8.3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1V2.8a1 1 0 0 1 1-1z"/><path d="M9 1.8v3.2h3.2"/>'),
    'ai-image': svg16('<rect x="2" y="2.6" width="12" height="10.8" rx="1.4"/><circle cx="5.7" cy="6.1" r="1.1"/><path d="m2.4 11.7 3.3-3.1 2.5 2.3 2.1-1.9 3.3 2.9"/>'),
    'ai-audio': svg16('<path d="M6 11.6V3.3l6.4-1.2v8.3"/><circle cx="4.3" cy="11.7" r="1.7"/><circle cx="10.7" cy="10.5" r="1.7"/>'),
    'ai-video': svg16('<rect x="1.8" y="4" width="8.6" height="8" rx="1.3"/><path d="m10.4 7.1 3.8-2.1v6l-3.8-2.1z"/>'),
    'ai-sparkle': svg16('<path d="M7 2.4c.5 2.7 1.5 3.7 4.2 4.2C8.5 7.1 7.5 8.1 7 10.8 6.5 8.1 5.5 7.1 2.8 6.6 5.5 6.1 6.5 5.1 7 2.4z"/><path d="M12 10.2c.2 1.1.6 1.5 1.7 1.7-1.1.2-1.5.6-1.7 1.7-.2-1.1-.6-1.5-1.7-1.7 1.1-.2 1.5-.6 1.7-1.7z"/>'),
};

/** Register the AI icons that are not on the page yet. */
export function ensureAiIcons(): void {
    for (const [id, svg] of Object.entries(ICONS)) if (iconMarkup(id) === null) registerIcon(id, svg);
}

/** The ids {@link ensureAiIcons} registers. */
export const AI_ICON_IDS: readonly string[] = Object.keys(ICONS);
