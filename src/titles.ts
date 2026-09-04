/**
 * Turning whatever a page calls itself into something usable as a note title.
 *
 * The v2 clipper took `page.title` as it came, which is fine for an article and
 * useless for a social post. A LinkedIn post reports its title as the entire
 * post text, spanning several lines, truncated with an ellipsis, with the
 * author's name bolted on after a pipe:
 *
 *     It's been a while since I've been excited by new possibilities for
 *     getting news to people, but I am now. Here's a picture of me in medieval
 *     garb to celebrate.\n\nWe've been stuck in the paradigm of… | Alejandro Tauber
 *
 * That is not a filename. Everything here exists to make it one, without
 * mangling the ordinary case where the title is already a title.
 */

/** Where a long title gets cut, in characters. */
const MAX_TITLE_CHARS = 60;

/**
 * Shortest a title may be after the trailing ` | Something` segment is removed.
 * Below this, removing it has taken the actual title away — "Chopin | GitHub
 * Next" is a title plus a site, "AI | The Guardian" is nearly all site — so the
 * suffix is kept rather than risk producing a stub.
 */
const MIN_AFTER_SUFFIX = 20;

/** Trailing ellipsis, in either the single-character or three-dot spelling. */
const TRAILING_ELLIPSIS = /(…|\.\.\.)\s*$/;

/**
 * Clean a raw page title.
 *
 * Order matters: collapse first so a multi-line title is one string, then strip
 * the site/author suffix while the whole title is still present, and only then
 * cut to length. Cutting first would leave the suffix stranded mid-title.
 */
export function cleanTitle(raw: string): string {
	let title = raw.replace(/\s+/g, " ").trim();
	if (!title) return "";

	title = stripSuffix(title);
	title = title.replace(TRAILING_ELLIPSIS, "").trim();
	title = truncateAtWord(title, MAX_TITLE_CHARS);

	// A title ending in a dangling separator reads as though something was lost.
	return title.replace(/[\s|–—:;,-]+$/, "").trim();
}

/**
 * Drop a trailing ` | Site Name` or ` — Site Name`, which is site furniture
 * rather than part of the title.
 *
 * Only the last segment goes, and only when enough title survives it. A title
 * that is *all* segments — "Foo | Bar" where Foo is short — keeps them, because
 * there is no way to tell which half was meant to be the name.
 */
function stripSuffix(title: string): string {
	const match = /^(.*\S)\s*[|–—]\s*[^|–—]{1,60}$/.exec(title);
	if (!match) return title;

	const head = match[1].trim();
	return head.length >= MIN_AFTER_SUFFIX ? head : title;
}

/** Cut to length on a word boundary, so a title never ends mid-word. */
function truncateAtWord(title: string, limit: number): string {
	if (title.length <= limit) return title;

	const cut = title.slice(0, limit);
	const lastSpace = cut.lastIndexOf(" ");

	// A "word" longer than the whole limit is a URL or a hash, not prose: cut it
	// bluntly rather than returning nothing.
	return (lastSpace > limit * 0.5 ? cut.slice(0, lastSpace) : cut).trim();
}

/**
 * A title for an item that has none — no link label, and a page that would not
 * give one up.
 *
 * The host alone, deliberately: the note's filename already carries the date as
 * a prefix, so including it here would produce "2026-09-01 lnkd.in 2026-09-01".
 * Collisions between two untitled links from the same host on the same day are
 * handled by the numeric suffix in `uniquePath`.
 */
export function fallbackTitle(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./, "");
	} catch {
		return "untitled";
	}
}

/**
 * Pick the best title available for a migrated item, in order of trust:
 * what the task line already called it, then what the page calls itself, then
 * the host.
 *
 * The line wins because Mathew has been reading and editing these lines for
 * weeks — where a label differs from the page's own title, the label is the one
 * that has been looked at by a human.
 */
export function chooseTitle(lineLabel: string | null, pageTitle: string, url: string): string {
	const fromLine = lineLabel ? cleanTitle(lineLabel) : "";
	if (fromLine) return fromLine;

	// A failed fetch returns the URL as the title; that is not a title.
	const fromPage = pageTitle && pageTitle !== url ? cleanTitle(pageTitle) : "";
	if (fromPage) return fromPage;

	return fallbackTitle(url);
}
