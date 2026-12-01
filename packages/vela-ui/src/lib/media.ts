// What an attachment is, without DOM: a file a user added to a prompt, a file part of a
// message, or a document a response cites. The components read these; a host maps its own
// message parts onto them.

export interface AiAttachment {
    /** Stable across renders: the key a remove reports. */
    id: string;
    /** `file` (default) for an upload or a file part, `source` for a cited document. */
    kind?: 'file' | 'source';
    filename?: string;
    /** A cited document's title, shown instead of the file name. */
    title?: string;
    /** The MIME type (`image/png`), which picks the preview and the icon. */
    mediaType?: string;
    /** Where the content is: an object URL, a data URL or a remote address. Images preview
     *  from it. */
    url?: string;
    /** Bytes. */
    size?: number;
    /** The picked file itself, for an attachment that comes from the prompt input. */
    file?: File;
}

export type AiMediaCategory = 'image' | 'video' | 'audio' | 'document' | 'source' | 'unknown';

/** What kind of content an attachment holds, from its kind and MIME type. */
export function mediaCategory(attachment: AiAttachment): AiMediaCategory {
    if (attachment.kind === 'source') return 'source';
    const type = attachment.mediaType ?? '';
    if (type.startsWith('image/')) return 'image';
    if (type.startsWith('video/')) return 'video';
    if (type.startsWith('audio/')) return 'audio';
    if (type.startsWith('application/') || type.startsWith('text/')) return 'document';
    return 'unknown';
}

/** The text an attachment shows: its title or file name, else what it is. */
export function attachmentLabel(attachment: AiAttachment): string {
    if (attachment.kind === 'source') return attachment.title || attachment.filename || 'Source';
    return attachment.filename || (mediaCategory(attachment) === 'image' ? 'Image' : 'Attachment');
}

/** The icon id of each category, from the kit's registry and the AI set. */
export const MEDIA_ICONS: Readonly<Record<AiMediaCategory, string>> = {
    image: 'ai-image',
    video: 'ai-video',
    audio: 'ai-audio',
    document: 'ai-file',
    source: 'ai-globe',
    unknown: 'ai-attach',
};

/** A file's content as a data URL, the form a model request carries it in. */
export function fileToDataUrl(file: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error ?? new Error('The file could not be read.'));
        reader.readAsDataURL(file);
    });
}

/** `1.4 MB`, `812 KB`, `96 B`. */
export function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes < 0) return '';
    if (bytes < 1024) return `${bytes} B`;
    const units = ['KB', 'MB', 'GB', 'TB'];
    let value = bytes / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    return `${value >= 100 ? Math.round(value) : Math.round(value * 10) / 10} ${units[unit]}`;
}

const SAFE_LINK = /^(?:https?:|mailto:|tel:)/i;

/** A link target a response or a source may point to, or null: web, mail and phone
 *  addresses and addresses relative to the page. A script or data address never passes. */
export function safeUrl(href: string): string | null {
    // Browsers drop these characters before reading a scheme, so they cannot hide one.
    const url = href.trim().replace(/[\u0000-\u001f\u007f\s]+/g, '');
    if (!url) return null;
    if (SAFE_LINK.test(url)) return url;
    return /^[a-z][a-z0-9+.-]*:/i.test(url) ? null : url;
}

/** The host a link names (`api.example.com`), or the address itself when it has none. */
export function hostOf(url: string): string {
    try {
        return new URL(url).host || url;
    } catch {
        return url;
    }
}
