/**
 * Turning a processed item into the markdown task line.
 *
 * Format: `- [ ] [title](url) #readme #project-tag 📅 YYYY-MM-DD`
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

	title = title.replace(/([[\]])/g, "\$1").replace(/\|/g, "\|");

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

	return [
		"- [ ]",
		`[${sanitiseTitle(item.title)}](${item.url})`,
		READ_TAG,
		...tags,
		`📅 ${dueDate}`,
	].join(" ");
}
