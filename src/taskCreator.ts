/**
 * Turning a processed item into the markdown task line.
 *
 * Format: `- [ ] [title](url) #readme #project-tag 📅 YYYY-MM-DD`
 */

import { ProcessedItem } from "./types";

const MAX_TITLE_CHARS = 100;

export const READ_TAG = "#readme";
export const TAGME_TAG = "#tagme";

/**
 * Make a page title safe to sit inside a markdown link label: collapse
 * whitespace, escape the characters that would break the link or a table, and
 * cap the length so the task stays readable.
 */
export function sanitiseTitle(raw: string): string {
	let title = raw.replace(/\s+/g, " ").trim();
	if (!title) title = "(untitled)";

	title = title.replace(/([[\]])/g, "\\$1").replace(/\|/g, "\\|");

	if (title.length > MAX_TITLE_CHARS) {
		title = `${title.slice(0, MAX_TITLE_CHARS - 1).trimEnd()}…`;
	}
	return title;
}

/**
 * Build the task line. An item whose tagging failed gets #tagme so it surfaces
 * for manual review rather than silently arriving untagged.
 */
export function buildTaskLine(item: ProcessedItem, dueDate: string): string {
	const tags = item.tagged ? item.tags : [TAGME_TAG];

	return [
		"- [ ]",
		`[${sanitiseTitle(item.title)}](${item.url})`,
		READ_TAG,
		...tags,
		`📅 ${dueDate}`,
	].join(" ");
}
