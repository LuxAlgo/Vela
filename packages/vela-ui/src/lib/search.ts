// Matching what a user types in a picker against what it lists, without DOM. Every word
// typed must be found: as it is written (best when it starts a word) anywhere in the entry's
// text, or failing that with its letters in order in the entry's name, so "c45" finds
// "Claude Haiku 4.5". The loose match reads the name alone: across a name, its maker and its
// id together, almost any three letters appear in order somewhere.

const normalize = (text: string): string =>
    text
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '');

function subsequence(text: string, term: string): boolean {
    let at = 0;
    for (const ch of term) {
        at = text.indexOf(ch, at);
        if (at < 0) return false;
        at += 1;
    }
    return true;
}

/** How well an entry answers `query`: 0 when it does not, higher for a closer match. `text`
 *  is everything the entry is found by, `name` what the loose match reads (default: the
 *  text). An empty query matches everything alike. */
export function matchScore(text: string, query: string, name: string = text): number {
    const terms = normalize(query).split(/\s+/).filter(Boolean);
    if (!terms.length) return 1;
    const hay = normalize(text);
    const loose = normalize(name);
    let score = 0;
    for (const term of terms) {
        const at = hay.indexOf(term);
        if (at === 0 || (at > 0 && /[^a-z0-9]/.test(hay[at - 1]!))) score += 3;
        else if (at > 0) score += 2;
        else if (subsequence(loose, term)) score += 1;
        else return 0;
    }
    return score;
}
