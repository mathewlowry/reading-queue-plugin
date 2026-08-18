/**
 * The pipeline: scan → fetch → tag → write task → delete original line.
 *
 * The note is read once up front, all the slow work (network) happens outside
 * any file lock, and the edits are applied at the end through `vault.process`,
 * which hands us the file's *current* contents. Anything you typed into the
 * note while the plugin was working is therefore preserved — the edits are
 * re-derived against the latest text rather than blindly overwriting it.
 */

import { App, TFile, moment } from "obsidian";
import { appendToSection, findSection, tidyBlankRuns } from "./sections";
import { extractUrl, scanInbox, uniqueUrls } from "./scanner";
import { fetchPage } from "./fetcher";
import { loadProjectTags, suggestTags } from "./tagger";
import { buildTaskLine, needsManualTags } from "./taskCreator";
import { ProcessedItem, ReadingQueueSettings } from "./types";

export interface RunSummary {
	processed: number;
	tagme: number;
	message: string;
	/** True when there was genuinely nothing to do. */
	idle: boolean;
}

export async function processTodaysNote(
	app: App,
	settings: ReadingQueueSettings,
): Promise<RunSummary> {
	const today = moment().format("YYYY-MM-DD");
	const dueDate = moment().add(1, "day").format("YYYY-MM-DD");
	const path = `${settings.dailyNotesFolder}/${today}.md`;

	const file = app.vault.getAbstractFileByPath(path);
	if (!(file instanceof TFile)) {
		return idle(`Reading queue: no daily note at ${path}`);
	}

	const lines = (await app.vault.read(file)).split("\n");
	const { bounds, links } = scanInbox(lines, settings.inboxHeading);

	if (!bounds) {
		return idle(`Reading queue: no "## ${settings.inboxHeading}" section in today's note`);
	}
	if (links.length === 0) {
		return idle("Reading queue: nothing new to process");
	}

	const projectTags = await loadProjectTags(app, settings.projectTagsPath);
	if (projectTags.length === 0 && settings.debug) {
		console.log(`[reading-queue] no project tags found at ${settings.projectTagsPath}`);
	}

	const items: ProcessedItem[] = [];
	for (const url of uniqueUrls(links)) {
		const page = await fetchPage(url);
		const result = await suggestTags(settings, projectTags, {
			url,
			title: page.title,
			content: page.content,
		});

		if (settings.debug) {
			console.log(`[reading-queue] ${url}`, {
				fetched: page.ok,
				title: page.title,
				tags: result.tags,
				error: result.error,
			});
		}

		items.push({
			url,
			title: page.title,
			tags: result.tags,
			tagged: result.ok,
		});
	}

	const processedUrls = new Set(items.map((item) => item.url));
	await app.vault.process(file, (data) =>
		applyChanges(data, items, processedUrls, settings, dueDate),
	);

	const tagme = items.filter(needsManualTags).length;
	const plural = items.length === 1 ? "" : "s";
	const suffix = tagme > 0 ? `, ${tagme} needing manual tags` : "";

	return {
		processed: items.length,
		tagme,
		idle: false,
		message: `Reading queue: added ${items.length} item${plural}${suffix}`,
	};
}

/**
 * Rewrite the note: delete every inbox line whose URL was processed, then
 * append the new tasks to the queue section.
 */
export function applyChanges(
	data: string,
	items: ProcessedItem[],
	processedUrls: Set<string>,
	settings: ReadingQueueSettings,
	dueDate: string,
): string {
	let lines = data.split("\n");

	const inbox = findSection(lines, settings.inboxHeading);
	if (!inbox) return data;

	// Delete the raw URL lines. Every occurrence goes, not just the first, so a
	// URL shared twice in one day doesn't linger.
	const doomed = new Set<number>();
	for (let i = inbox.start; i < inbox.end; i++) {
		const url = extractUrl(lines[i]);
		if (url && processedUrls.has(url)) doomed.add(i);
	}
	if (doomed.size > 0) {
		lines = lines.filter((_, index) => !doomed.has(index));
		const tidiedInbox = findSection(lines, settings.inboxHeading);
		if (tidiedInbox) lines = tidyBlankRuns(lines, tidiedInbox);
	}

	// Make sure the queue section exists, directly above the inbox.
	let queue = findSection(lines, settings.queueHeading);
	if (!queue) {
		const inboxNow = findSection(lines, settings.inboxHeading);
		if (!inboxNow) return lines.join("\n");
		lines.splice(inboxNow.headingIndex, 0, `## ${settings.queueHeading}`, "");
		queue = findSection(lines, settings.queueHeading);
	}
	if (!queue) return lines.join("\n");

	const taskLines = items.map((item) => buildTaskLine(item, dueDate));
	return appendToSection(lines, queue, taskLines).join("\n");
}

function idle(message: string): RunSummary {
	return { processed: 0, tagme: 0, idle: true, message };
}
