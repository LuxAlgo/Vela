// Markdown, as a model writes it, parsed into blocks without DOM: paragraphs, headings,
// fenced code, quotes, lists (nested, ordered, task lists), tables and rules, with inline
// emphasis, code, links and line breaks. Raw HTML is never interpreted: it stays text.
//
// A response arrives in pieces, so the text is often cut inside a construct. With
// `streaming`, a construct the text has opened and not closed yet reads as if it were closed
// (bold text is bold from its first word, an open fence is a code block), instead of showing
// its markers until the closing one arrives.

export type MarkdownInline =
    | { type: 'text'; text: string }
    | { type: 'strong' | 'em' | 'del'; children: MarkdownInline[] }
    | { type: 'code'; text: string }
    | { type: 'link'; href: string; children: MarkdownInline[] }
    | { type: 'image'; src: string; alt: string }
    | { type: 'break' };

export type MarkdownAlign = 'start' | 'center' | 'end' | null;

export interface MarkdownListItem {
    /** A task item's state; null for a plain item. */
    checked: boolean | null;
    children: MarkdownBlock[];
}

export type MarkdownBlock = (
    | { type: 'paragraph'; children: MarkdownInline[] }
    | { type: 'heading'; level: number; children: MarkdownInline[] }
    | { type: 'code'; language: string; text: string; closed: boolean }
    | { type: 'quote'; children: MarkdownBlock[] }
    | { type: 'list'; ordered: boolean; start: number; items: MarkdownListItem[] }
    | { type: 'table'; align: MarkdownAlign[]; head: MarkdownInline[][]; rows: MarkdownInline[][][] }
    | { type: 'rule' }
) & {
    /** The block's source text: two blocks with the same source render the same. */
    raw: string;
};

export interface MarkdownOptions {
    /** The text is still arriving: read constructs it has not closed yet as closed. */
    streaming?: boolean;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}>[ ]?/;
const ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])(?:( +)(.*)|$)/;
const TABLE_CELL = /^:?-+:?$/;
const TASK = /^\[([ xX])\](?:[ \t]+|$)/;
const PUNCTUATION = /[!-/:-@[-`{-~]/;

const isBlank = (line: string): boolean => line.trim() === '';
const indentOf = (line: string): number => line.length - line.trimStart().length;
const expandTabs = (line: string): string => line.replace(/^[ \t]+/, (lead) => lead.replace(/\t/g, '    '));

function runLength(src: string, at: number, ch: string): number {
    let n = 0;
    while (src[at + n] === ch) n += 1;
    return n;
}

/** A table row's cells: split on the bars outside code spans, the outer bars dropped. */
function splitRow(line: string): string[] {
    const cells: string[] = [];
    let cell = '';
    let inCode = false;
    const text = line.trim();
    for (let i = 0; i < text.length; i += 1) {
        const c = text[i]!;
        if (c === '\\' && text[i + 1] === '|') {
            cell += '|';
            i += 1;
        } else if (c === '`') {
            inCode = !inCode;
            cell += c;
        } else if (c === '|' && !inCode) {
            cells.push(cell);
            cell = '';
        } else cell += c;
    }
    cells.push(cell);
    if (cells.length > 1 && cells[0]!.trim() === '') cells.shift();
    if (cells.length > 1 && cells[cells.length - 1]!.trim() === '') cells.pop();
    return cells.map((c) => c.trim());
}

function tableStartsAt(lines: readonly string[], i: number): boolean {
    const head = lines[i]!;
    const rule = lines[i + 1];
    if (rule === undefined || !head.includes('|') || !rule.includes('-')) return false;
    const marks = splitRow(rule);
    return marks.every((m) => TABLE_CELL.test(m)) && splitRow(head).length === marks.length;
}

/** Whether the line at `i` opens a block that ends the paragraph above it. */
function interruptsParagraph(lines: readonly string[], i: number): boolean {
    const line = lines[i]!;
    if (FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line)) return true;
    const item = ITEM.exec(line);
    // Only a list that starts at 1, with text: a line that opens on "2019." is prose.
    if (item && item[4] !== undefined && item[4] !== '' && (!/\d/.test(item[2]!) || parseInt(item[2]!, 10) === 1)) return true;
    return tableStartsAt(lines, i);
}

function parseList(lines: readonly string[], from: number, lenient: boolean): { block: Omit<Extract<MarkdownBlock, { type: 'list' }>, 'raw'>; next: number } {
    const first = ITEM.exec(lines[from]!)!;
    const ordered = /\d/.test(first[2]!);
    const base = first[1]!.length;
    const items: MarkdownListItem[] = [];
    let i = from;
    while (i < lines.length) {
        const line = lines[i]!;
        const m = RULE.test(line) ? null : ITEM.exec(line);
        if (!m || m[1]!.length !== base || /\d/.test(m[2]!) !== ordered) break;
        const gap = m[3]?.length ?? 1;
        const content = base + m[2]!.length + (gap > 4 ? 1 : gap);
        const own: string[] = [m[4] ?? ''];
        i += 1;
        while (i < lines.length) {
            const l = lines[i]!;
            if (isBlank(l)) {
                // Blank lines stay in the item only when indented text follows them.
                let j = i + 1;
                while (j < lines.length && isBlank(lines[j]!)) j += 1;
                if (j < lines.length && indentOf(lines[j]!) >= content) {
                    for (; i < j; i += 1) own.push('');
                    continue;
                }
                break;
            }
            const indent = indentOf(l);
            if (indent >= content) own.push(l.slice(content));
            // Models indent a nested list by two or three spaces whatever the marker's width.
            else if (indent > base && ITEM.test(l)) own.push(l.slice(indent));
            else if (ITEM.test(l) || interruptsParagraph(lines, i)) break;
            else own.push(l.trimStart());
            i += 1;
        }
        const task = TASK.exec(own[0]!);
        if (task) own[0] = own[0]!.slice(task[0].length);
        items.push({ checked: task ? task[1] !== ' ' : null, children: parseBlocks(own, lenient) });
        let j = i;
        while (j < lines.length && isBlank(lines[j]!)) j += 1;
        if (j === i) continue;
        const after = j < lines.length && !RULE.test(lines[j]!) ? ITEM.exec(lines[j]!) : null;
        if (!after || after[1]!.length !== base || /\d/.test(after[2]!) !== ordered) break;
        i = j;
    }
    return { block: { type: 'list', ordered, start: ordered ? parseInt(first[2]!, 10) : 1, items }, next: i };
}

function parseBlocks(input: readonly string[], lenient: boolean): MarkdownBlock[] {
    const lines = input.map(expandTabs);
    const out: MarkdownBlock[] = [];
    let i = 0;
    while (i < lines.length) {
        const line = lines[i]!;
        if (isBlank(line)) {
            i += 1;
            continue;
        }
        const start = i;
        const raw = (): string => lines.slice(start, i).join('\n');
        const fence = FENCE.exec(line);
        if (fence && !(fence[1]![0] === '`' && fence[2]!.includes('`'))) {
            const marker = fence[1]!;
            const indent = indentOf(line);
            const body: string[] = [];
            let closed = false;
            i += 1;
            while (i < lines.length) {
                const l = lines[i]!;
                const end = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(l);
                i += 1;
                if (end && end[1]![0] === marker[0] && end[1]!.length >= marker.length) {
                    closed = true;
                    break;
                }
                body.push(l.slice(Math.min(indent, indentOf(l))));
            }
            out.push({ type: 'code', language: fence[2]!.trim().split(/\s+/)[0] ?? '', text: body.join('\n'), closed, raw: raw() });
            continue;
        }
        const heading = HEADING.exec(line);
        if (heading) {
            i += 1;
            out.push({ type: 'heading', level: heading[1]!.length, children: parseInline((heading[2] ?? '').trim(), lenient), raw: raw() });
            continue;
        }
        if (RULE.test(line)) {
            i += 1;
            out.push({ type: 'rule', raw: raw() });
            continue;
        }
        if (QUOTE.test(line)) {
            const inner: string[] = [];
            while (i < lines.length && QUOTE.test(lines[i]!)) {
                inner.push(lines[i]!.replace(QUOTE, ''));
                i += 1;
            }
            out.push({ type: 'quote', children: parseBlocks(inner, lenient), raw: raw() });
            continue;
        }
        if (ITEM.test(line)) {
            const list = parseList(lines, i, lenient);
            i = list.next;
            out.push({ ...list.block, raw: raw() });
            continue;
        }
        if (tableStartsAt(lines, i)) {
            const head = splitRow(line);
            const align = splitRow(lines[i + 1]!).map((m): MarkdownAlign => (m.startsWith(':') && m.endsWith(':') ? 'center' : m.endsWith(':') ? 'end' : m.startsWith(':') ? 'start' : null));
            const rows: MarkdownInline[][][] = [];
            i += 2;
            while (i < lines.length && !isBlank(lines[i]!) && lines[i]!.includes('|')) {
                const cells = splitRow(lines[i]!);
                rows.push(head.map((_, c) => parseInline(cells[c] ?? '', lenient)));
                i += 1;
            }
            out.push({ type: 'table', align, head: head.map((c) => parseInline(c, lenient)), rows, raw: raw() });
            continue;
        }
        const text: string[] = [line.trimStart()];
        i += 1;
        while (i < lines.length && !isBlank(lines[i]!) && !interruptsParagraph(lines, i)) {
            text.push(lines[i]!.trimStart());
            i += 1;
        }
        out.push({ type: 'paragraph', children: parseInline(text.join('\n'), lenient), raw: raw() });
    }
    return out;
}

/** The index of the backtick run that closes a code span opened by `size` backticks. */
function findCodeClose(src: string, from: number, size: number): number {
    let i = from;
    while (i < src.length) {
        if (src[i] !== '`') {
            i += 1;
            continue;
        }
        const run = runLength(src, i, '`');
        if (run === size) return i;
        i += run;
    }
    return -1;
}

/** The index where the emphasis opened before `from` closes, or -1: a run of `ch` that
 *  follows text, outside code spans. `size` 2 is strong (and strikethrough), 1 emphasis. */
function findClose(src: string, from: number, ch: string, size: 1 | 2): number {
    let i = from;
    while (i < src.length) {
        const c = src[i]!;
        if (c === '\\') {
            i += 2;
            continue;
        }
        if (c === '`') {
            const run = runLength(src, i, '`');
            const close = findCodeClose(src, i + run, run);
            i = close >= 0 ? close + run : i + run;
            continue;
        }
        if (c !== ch) {
            i += 1;
            continue;
        }
        const run = runLength(src, i, ch);
        const before = src[i - 1] ?? ' ';
        const after = src[i + run] ?? ' ';
        const closes = i > from && !/\s/.test(before) && !(ch === '_' && /[A-Za-z0-9]/.test(after));
        if (size === 2) {
            if (run >= 2 && closes) return i + run - 2;
            i += run;
        } else if (run === 1) {
            if (closes) return i;
            i += 1;
        } else if (run >= 3 && closes) {
            return i + run - 1;
        } else {
            // A strong run inside the emphasis: step over the pair it opens.
            const inner = findClose(src, i + run, ch, 2);
            i = inner >= 0 ? inner + 2 : i + run;
        }
    }
    return -1;
}

interface LinkMatch {
    /** The index of the `]` that ends the link's text. */
    textEnd: number;
    /** The address, or null for a link whose address is still arriving. */
    href: string | null;
    /** The index after the link. */
    end: number;
}

/** A `[text](address "title")` link whose `[` is at `at`. */
function readLink(src: string, at: number, lenient: boolean): LinkMatch | null {
    let depth = 0;
    let i = at;
    let textEnd = -1;
    while (i < src.length) {
        const c = src[i]!;
        if (c === '\\') i += 1;
        else if (c === '`') {
            const run = runLength(src, i, '`');
            const close = findCodeClose(src, i + run, run);
            i = close >= 0 ? close + run - 1 : i + run - 1;
        } else if (c === '[') depth += 1;
        else if (c === ']') {
            depth -= 1;
            if (depth === 0) {
                textEnd = i;
                break;
            }
        }
        i += 1;
    }
    if (textEnd < 0 || src[textEnd + 1] !== '(') return null;
    let j = textEnd + 2;
    let parens = 0;
    while (j < src.length) {
        const c = src[j]!;
        if (c === '\\') j += 1;
        else if (c === '(') parens += 1;
        else if (c === ')') {
            if (parens === 0) break;
            parens -= 1;
        } else if (c === '\n') return null;
        j += 1;
    }
    if (j >= src.length) return lenient ? { textEnd, href: null, end: src.length } : null;
    let href = src.slice(textEnd + 2, j).trim();
    const title = /^(\S*)\s+(?:"[^"]*"|'[^']*'|\([^)]*\))$/.exec(href);
    if (title) href = title[1]!;
    if (href.startsWith('<') && href.endsWith('>')) href = href.slice(1, -1);
    return { textEnd, href: href.replace(/\\([!-/:-@[-`{-~])/g, '$1'), end: j + 1 };
}

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', hellip: '…', mdash: '—', ndash: '–', rarr: '→', larr: '←', times: '×', copy: '©' };

function readEntity(src: string, at: number): { text: string; end: number } | null {
    const m = /^&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]{2,8}));/i.exec(src.slice(at, at + 12));
    if (!m) return null;
    let text: string | undefined;
    if (m[3]) text = ENTITIES[m[3].toLowerCase()];
    else {
        const code = m[1] ? parseInt(m[1], 16) : parseInt(m[2]!, 10);
        if (code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)) text = String.fromCodePoint(code);
    }
    return text === undefined ? null : { text, end: at + m[0].length };
}

/** A bare address without the punctuation that ends the sentence around it. */
function trimUrl(url: string): string {
    let out = url.replace(/[.,;:!?'"*_~]+$/, '');
    while (out.endsWith(')') && out.split('(').length < out.split(')').length) out = out.slice(0, -1);
    return out;
}

/** Inline content: emphasis, code, links, breaks. */
export function parseInline(source: string, lenient = false): MarkdownInline[] {
    // A marker that has just arrived with nothing after it opens nothing yet.
    const src = lenient ? source.replace(/(^|\s)(?:\*{1,3}|_{1,3}|~{1,2}|`{1,2})$/, '$1') : source;
    const out: MarkdownInline[] = [];
    let text = '';
    const flush = (): void => {
        if (!text) return;
        out.push({ type: 'text', text });
        text = '';
    };
    let i = 0;
    while (i < src.length) {
        const c = src[i]!;
        const next = src[i + 1];
        if (c === '\\' && next !== undefined) {
            if (next === '\n') {
                flush();
                out.push({ type: 'break' });
                i += 2;
                continue;
            }
            if (PUNCTUATION.test(next)) {
                text += next;
                i += 2;
                continue;
            }
        }
        if (c === '`') {
            const run = runLength(src, i, '`');
            const close = findCodeClose(src, i + run, run);
            if (close >= 0 || lenient) {
                let code = src.slice(i + run, close >= 0 ? close : src.length).replace(/\n/g, ' ');
                if (code.length > 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim()) code = code.slice(1, -1);
                flush();
                out.push({ type: 'code', text: code });
                i = close >= 0 ? close + run : src.length;
            } else {
                text += src.slice(i, i + run);
                i += run;
            }
            continue;
        }
        if (c === '!' && next === '[') {
            const link = readLink(src, i + 1, false);
            if (link && link.href !== null) {
                flush();
                out.push({ type: 'image', src: link.href, alt: src.slice(i + 2, link.textEnd) });
                i = link.end;
                continue;
            }
        }
        if (c === '[') {
            const link = readLink(src, i, lenient);
            if (link) {
                flush();
                const children = parseInline(src.slice(i + 1, link.textEnd), lenient);
                if (link.href === null) out.push(...children);
                else out.push({ type: 'link', href: link.href, children });
                i = link.end;
                continue;
            }
        }
        if (c === '<') {
            const rest = src.slice(i);
            const br = /^<br\s*\/?>/i.exec(rest);
            if (br) {
                flush();
                out.push({ type: 'break' });
                i += br[0].length;
                continue;
            }
            const auto = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i.exec(rest);
            if (auto) {
                flush();
                out.push({ type: 'link', href: auto[1]!, children: [{ type: 'text', text: auto[1]!.replace(/^mailto:/i, '') }] });
                i += auto[0].length;
                continue;
            }
        }
        if (c === 'h' && !/[A-Za-z0-9_/]/.test(src[i - 1] ?? ' ')) {
            const bare = /^https?:\/\/[^\s<>]+/.exec(src.slice(i));
            const url = bare ? trimUrl(bare[0]) : '';
            if (url.length > 'https://'.length) {
                flush();
                out.push({ type: 'link', href: url, children: [{ type: 'text', text: url }] });
                i += url.length;
                continue;
            }
        }
        if (c === '&') {
            const entity = readEntity(src, i);
            if (entity) {
                text += entity.text;
                i = entity.end;
                continue;
            }
        }
        if (c === '*' || c === '_' || c === '~') {
            const run = runLength(src, i, c);
            const before = src[i - 1] ?? ' ';
            const opens = !/\s/.test(src[i + run] ?? ' ') && !(c === '_' && /[A-Za-z0-9]/.test(before));
            const size: 1 | 2 = run >= 2 ? 2 : 1;
            if (opens && (c !== '~' || size === 2)) {
                const close = findClose(src, i + size, c, size);
                if (close >= 0 || lenient) {
                    flush();
                    const children = parseInline(src.slice(i + size, close >= 0 ? close : src.length), lenient);
                    out.push({ type: c === '~' ? 'del' : size === 2 ? 'strong' : 'em', children });
                    i = close >= 0 ? close + size : src.length;
                    continue;
                }
            }
            text += src.slice(i, i + run);
            i += run;
            continue;
        }
        if (c === '\n') {
            const hard = / {2,}$/.test(text);
            text = text.replace(/ +$/, '');
            if (hard) {
                flush();
                out.push({ type: 'break' });
            } else text += '\n';
            i += 1;
            continue;
        }
        text += c;
        i += 1;
    }
    flush();
    return out;
}

/** The blocks of a markdown text. */
export function parseMarkdown(text: string, options: MarkdownOptions = {}): MarkdownBlock[] {
    return parseBlocks(text.replace(/\r\n?/g, '\n').split('\n'), options.streaming === true);
}

/** The text an inline run reads as, without its formatting. */
export function inlineText(nodes: readonly MarkdownInline[]): string {
    let out = '';
    for (const n of nodes) {
        if (n.type === 'text' || n.type === 'code') out += n.text;
        else if (n.type === 'break') out += '\n';
        else if (n.type === 'image') out += n.alt;
        else out += inlineText(n.children);
    }
    return out;
}
