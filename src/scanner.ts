/**
 * Finding shared URLs in the inbox section.
 *
 * Real notes contain URLs in several shapes: bare on their own line, wrapped as
 * `[url](url)` by a share sheet, inside angle brackets, or preceded by a quote
 * the user pasted alongside the link. Everything in the section that isn't a
 * URL — the italic description line under the heading, stray quotes — is left
 * strictly alone.
 */

import { findSection, SectionBounds } from "./sections";
import { SharedLink } from "./types";

const MARKDOWN_LINK = /\[[^\]]*\]\(\s*(https?:\/\/[^\s)]+)\s*\)/i;
const ANGLE_URL = /<(https?:\/\/[^>\s]+)>/i;
const BARE_URL = /(https?:\/\/[^\s<>"'`\]]+)/i;

/**
 * Trailing characters that are almost always sentence punctuation rather than
 * part of the URL. Note the trade-off: a URL genuinely ending in one of these
 * (a text-fragment anchor ending in a full stop, say) loses that character.
 * Sentence punctuation is far more common, so this is the safer default.
 */
const TRAILING_PUNCTUATION = /[.,;:!?)\]}>"'*]+$/;

/** Pull the first URL out of a line, or null if there isn't one. */
export function extractUrl(line: string): string | null {
	const markdown = MARKDOWN_LINK.exec(line);
	if (markdown) return markdown[1];

	const angled = ANGLE_URL.exec(line);
	if (angled) return angled[1];

	const bare = BARE_URL.exec(line);
	if (!bare) return null;

	const trimmed = bare[1].replace(TRAILING_PUNCTUATION, "");
	return trimmed.length > 0 ? trimmed : null;
}

/**
 * Collect every URL in the inbox section. Each entry is unprocessed by
 * definition: processed URLs have their line deleted, so anything still
 * present is new.
 */
export function scanInbox(
	lines: string[],
	inboxHeading: string,
): { bounds: SectionBounds | null; links: SharedLink[] } {
	const bounds = findSection(lines, inboxHeading);
	if (!bounds) return { bounds: null, links: [] };

	const links: SharedLink[] = [];
	for (let i = bounds.start; i < bounds.end; i++) {
		const url = extractUrl(lines[i]);
		if (url) links.push({ url, lineIndex: i });
	}

	return { bounds, links };
}

/** First occurrence of each URL, in the order they appear. */
export function uniqueUrls(links: SharedLink[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const link of links) {
		if (seen.has(link.url)) continue;
		seen.add(link.url);
		out.push(link.url);
	}
	return out;
}

/**
 * Every URL that already carries a task in the queue section.
 *
 * This is the duplicate guard. Deleting the inbox line was meant to be enough,
 * but that only holds while one machine is doing the deleting: if a second
 * device processed the same link before the deletion reached it, both tasks
 * survive the merge. Reading the queue back and refusing to write a URL that is
 * already there does not depend on timing at all.
 */
export function queuedUrls(lines: string[], queueHeading: string): Set<string> {
	const urls = new Set<string>();
	const bounds = findSection(lines, queueHeading);
	if (!bounds) return urls;

	for (let i = bounds.start; i < bounds.end; i++) {
		const url = extractUrl(lines[i]);
		if (url) urls.add(url);
	}
	return urls;
}
