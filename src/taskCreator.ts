/**
 * Turning a processed item into the markdown task line.
 *
 * Format: `- [ ] [[note|title]] ([source](url)) #readme #project-tag 📅 date`
 *
 * The task now points at the resource note rather than straight out to the web,
 * so reading something starts inside the vault with the clipped text, not in a
 * browser tab. The original URL rides along in a second, smaller link: it is
 * what you want when the clip is thin or you need to cite the source, and it
 * keeps the old URL-based duplicate check working as a second line of defence
 * behind the folder index.
 *
 * When there is no note — creation switched off, or the write failed — the line
 * falls back to exactly the v1 format, linking the title straight to the URL.
 */

import { ProcessedItem } from "./types";

const MAX_TITLE_CHARS = 100;

export const READ_TAG = "#readme";
export const TAGME_TAG = "#tagme";
export const LOW_CONFIDENCE_TAG = "#low";

/**
 * Make a page title safe to sit inside a markdown link label: collapse
 * whitespace, escape the characters that would break the link or a table, and
 * cap the length so the task stays readable.
 */
export function sanitiseTitle(raw: string): string {
	let title = raw.replace(/\s+/g, " ").trim();
	if (!title) title = "(untitled)";

	// Neutralise the characters that would close a link early or split a
	// wikilink alias. This previously tried to backslash-escape them and
	// silently did nothing — `"\$1"` is just `"$1"`, which substitutes the
	// character straight back in. It went unnoticed because a stray bracket
	// only broke the display of a link that still worked; inside a wikilink
	// alias it breaks the link itself.
	//
	// Substituted rather than escaped: a backslash renders literally inside a
	// wikilink alias, which looks worse than a swapped bracket.
	title = title
		.replace(/\[/g, "(")
		.replace(/\]/g, ")")
		.replace(/\|/g, "-");

	if (title.length > MAX_TITLE_CHARS) {
		title = `${title.slice(0, MAX_TITLE_CHARS - 1).trimEnd()}…`;
	}
	return title;
}

/**
 * True when an item would otherwise arrive with no project tag at all — either
 * because tagging failed, or because it succeeded and nothing matched. Both
 * cases need a human eye, so both get #tagme.
 */
export function needsManualTags(item: ProcessedItem): boolean {
	return !item.tagged || item.tags.length === 0;
}

/**
 * True when the model assigned tags but rated the match borderline. Only
 * meaningful alongside real tags: an item with no tags is already flagged with
 * #tagme, and #low would add nothing to it.
 */
export function isBorderline(item: ProcessedItem): boolean {
	return !needsManualTags(item) && item.confidence === "low";
}

/**
 * Build the task line. An item with no project tags gets #tagme so it surfaces
 * for manual review rather than silently arriving untagged; an item whose tags
 * the model judged borderline gets #low alongside them, so you can see at a
 * glance which tags are worth a second look.
 */
export function buildTaskLine(item: ProcessedItem, dueDate: string): string {
	const tags = needsManualTags(item)
		? [TAGME_TAG]
		: isBorderline(item)
			? [...item.tags, LOW_CONFIDENCE_TAG]
			: item.tags;

	const title = sanitiseTitle(item.title);
	const link = item.notePath
		? `[[${item.notePath}|${title}]] ([source](${item.url}))`
		: `[${title}](${item.url})`;

	return ["- [ ]", link, READ_TAG, ...tags, `📅 ${dueDate}`].join(" ");
}
