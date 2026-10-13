/**
 * The pipeline: scan → fetch → tag → write task → delete original line.
 *
 * The note is read once up front, all the slow work (network) happens outside
 * any file lock, and the edits are applied at the end through `vault.process`,
 * which hands us the file's *current* contents. Anything you typed into the
 * note while the plugin was working is therefore preserved — the edits are
 * re-derived against the latest text rather than blindly overwriting it.
 *
 * Two things here exist because of the Sync race (see `syncGate.ts`):
 *
 * - **More than one day is swept.** A link the plugin never saw — because it
 *   ran before Sync delivered it, or because that machine wasn't opened that
 *   day — used to be lost for good, since only today was ever examined. It now
 *   resurfaces on a later run instead. Items found in an earlier note are
 *   written back into *that* note: it keeps each edit to a single file, and the
 *   due date is tomorrow either way, so the task still surfaces in the queue at
 *   the right time.
 * - **A URL already carrying a task is never written twice.** Deleting the
 *   inbox line was meant to prevent that, and does — but only on the machine
 *   that did the deleting. Reading the queue back and refusing a URL already in
 *   it doesn't depend on timing, on Sync, or on how many devices are involved.
 *
 * Since the task links to a resource note rather than to the web, that second
 * guard is answered from two places rather than one:
 *
 * 1. **The notes folder** — every resource note carries its `url` in
 *    frontmatter, so the folder knows every link ever processed, on any day, on
 *    any machine. This is the real guard now, and it is stronger than what it
 *    replaces: the queue-section check could only ever see the note it was
 *    reading, so a link shared again a week later was reprocessed.
 * 2. **The queue section**, exactly as before. Kept deliberately: the task line
 *    still carries the source URL, so the old check still works, and it is the
 *    one performed *inside* `vault.process` against the note's contents at the
 *    instant of writing. The folder index is a snapshot; this one is atomic.
 */

import { App, TFile, moment } from "obsidian";
import { appendToSection, findSection, tidyBlankRuns } from "./sections";
import { extractUrl, queuedUrls, scanInbox, uniqueUrls } from "./scanner";
import { fetchPage } from "./fetcher";
import { loadProjectTags, suggestTags } from "./tagger";
import { buildTaskLine, isBorderline, needsManualTags } from "./taskCreator";
import { createResourceNote, indexNotesByUrl } from "./noteCreator";
import { ProcessedItem, ProjectTag, ReadingQueueSettings } from "./types";

export interface RunSummary {
	processed: number;
	/** Items that arrived with no project tag, so carry #tagme. */
	tagme: number;
	/** Items tagged, but with low confidence, so carry #low. */
	borderline: number;
	/** URLs skipped because a task for them already existed. */
	duplicates: number;
	/** Items that came from a day earlier than today. */
	caughtUp: number;
	message: string;
	/** True when there was genuinely nothing to do. */
	idle: boolean;
}

/** Why a note produced nothing, when it produced nothing. */
type NoteStatus = "ok" | "no-section" | "empty";

interface NoteResult {
	date: string;
	written: ProcessedItem[];
	duplicates: number;
	status: NoteStatus;
}

export async function processDailyNotes(
	app: App,
	settings: ReadingQueueSettings,
): Promise<RunSummary> {
	const today = moment().format("YYYY-MM-DD");
	const dueDate = moment().add(1, "day").format("YYYY-MM-DD");
	const folder = settings.dailyNotesFolder.replace(/\/+$/, "");
	const catchUp = Number.isFinite(settings.catchUpDays)
		? Math.max(0, Math.floor(settings.catchUpDays))
		: 0;

	// The tag list is the same for every note, and reading it is the only work
	// worth doing once. Loaded on first need, so a run with nothing to process
	// opens no other files.
	let cachedTags: ProjectTag[] | null = null;
	const projectTags = async (): Promise<ProjectTag[]> => {
		if (!cachedTags) {
			cachedTags = await loadProjectTags(app, settings.projectTagsPath);
			if (cachedTags.length === 0 && settings.debug) {
				console.log(`[reading-queue] no project tags found at ${settings.projectTagsPath}`);
			}
		}
		return cachedTags;
	};

	// One snapshot of the resource-note folder for the whole run. It is the
	// same for every day swept, and it is also carried forward as notes are
	// written, so a URL shared on two different days is processed once.
	const knownUrls = settings.createNotes
		? indexNotesByUrl(app, settings.notesFolder)
		: new Map<string, string>();

	const todayPath = `${folder}/${today}.md`;
	let todayStatus: NoteStatus | "missing" = "missing";
	const results: NoteResult[] = [];

	for (let offset = 0; offset <= catchUp; offset++) {
		const date = moment().subtract(offset, "days").format("YYYY-MM-DD");
		const file = app.vault.getAbstractFileByPath(`${folder}/${date}.md`);

		// An earlier day with no note is entirely normal — a weekend, a holiday,
		// a machine that was never opened. Only today's absence is worth saying.
		if (!(file instanceof TFile)) continue;

		const result = await processNote(
			app,
			settings,
			file,
			date,
			dueDate,
			projectTags,
			knownUrls,
		);
		if (offset === 0) todayStatus = result.status;
		results.push(result);
	}

	const written = results.flatMap((result) => result.written);
	const duplicates = results.reduce((total, result) => total + result.duplicates, 0);
	const caughtUp = results
		.filter((result) => result.date !== today)
		.reduce((total, result) => total + result.written.length, 0);

	if (written.length === 0 && duplicates === 0) {
		if (todayStatus === "missing") return idle(`Reading queue: no daily note at ${todayPath}`);
		if (todayStatus === "no-section") {
			return idle(`Reading queue: no "## ${settings.inboxHeading}" section in today's note`);
		}
		return idle("Reading queue: nothing new to process");
	}

	const tagme = written.filter(needsManualTags).length;
	const borderline = written.filter(isBorderline).length;
	const plural = written.length === 1 ? "" : "s";

	const notes: string[] = [];
	if (caughtUp > 0) notes.push(`${caughtUp} from an earlier day`);
	if (tagme > 0) notes.push(`${tagme} needing manual tags`);
	if (borderline > 0) notes.push(`${borderline} tagged with low confidence`);
	if (duplicates > 0) notes.push(`${duplicates} already queued, skipped`);
	const suffix = notes.length > 0 ? `, ${notes.join(", ")}` : "";

	return {
		processed: written.length,
		tagme,
		borderline,
		duplicates,
		caughtUp,
		idle: false,
		message: `Reading queue: added ${written.length} item${plural}${suffix}`,
	};
}

/** Scan, tag and rewrite a single daily note. */
async function processNote(
	app: App,
	settings: ReadingQueueSettings,
	file: TFile,
	date: string,
	dueDate: string,
	projectTags: () => Promise<ProjectTag[]>,
	knownUrls: Map<string, string>,
): Promise<NoteResult> {
	const lines = (await app.vault.read(file)).split("\n");
	const { bounds, links } = scanInbox(lines, settings.inboxHeading);

	if (!bounds) return { date, written: [], duplicates: 0, status: "no-section" };

	const found = uniqueUrls(links);
	if (found.length === 0) return { date, written: [], duplicates: 0, status: "empty" };

	// Cheap duplicate pass. Catching these before the network work means a
	// re-processed link costs neither a fetch nor an API call — which was half
	// the reason the duplicates were worth fixing at all.
	const alreadyQueued = queuedUrls(lines, settings.queueHeading);
	const candidates = found.filter(
		(url) => !alreadyQueued.has(url) && !knownUrls.has(url),
	);

	const tags = candidates.length > 0 ? await projectTags() : [];

	const items: ProcessedItem[] = [];
	for (const url of candidates) {
		const page = await fetchPage(url, settings);
		const result = await suggestTags(settings, tags, {
			url,
			title: page.title,
			description: page.description,
			content: page.content,
			shell: page.shell,
		});

		const item: ProcessedItem = {
			url,
			title: page.title,
			tags: result.tags,
			tagged: result.ok,
			confidence: result.confidence,
			notePath: null,
		};

		// The note is written before the task, so the task can link to it. If
		// it fails, `notePath` stays null and the task falls back to linking
		// the URL directly — a lost clip, not a lost item.
		if (settings.createNotes) {
			item.notePath = await createResourceNote(app, settings, item, page, date);
			if (item.notePath) knownUrls.set(url, `${item.notePath}.md`);
		}

		if (settings.debug) {
			console.log(`[reading-queue] ${url}`, {
				note: date,
				fetched: page.ok,
				shell: page.shell,
				title: page.title,
				description: page.description,
				excerptChars: page.content.length,
				clippedChars: page.markdown.length,
				notePath: item.notePath,
				tags: result.tags,
				confidence: result.confidence,
				reasoning: result.reasoning,
				error: result.error,
			});
		}

		items.push(item);
	}

	// Every URL found leaves the inbox, including the ones already queued —
	// those have been dealt with, just not by this run.
	const processedUrls = new Set(found);

	let outcome: ApplyOutcome = { written: [], skipped: [] };
	await app.vault.process(file, (data) => {
		const applied = applyChanges(data, items, processedUrls, settings, dueDate);
		outcome = applied.outcome;
		return applied.text;
	});

	const duplicates = found.length - candidates.length + outcome.skipped.length;
	if (settings.debug && duplicates > 0) {
		console.log(`[reading-queue] ${date}: skipped ${duplicates} URL(s) already in the queue`, {
			beforeTagging: found.filter((url) => alreadyQueued.has(url)),
			atWriteTime: outcome.skipped,
		});
	}

	return { date, written: outcome.written, duplicates, status: "ok" };
}

export interface ApplyOutcome {
	/** Items that actually became task lines. */
	written: ProcessedItem[];
	/** URLs dropped at write time because the note already had a task. */
	skipped: string[];
}

export interface ApplyResult {
	text: string;
	outcome: ApplyOutcome;
}

/**
 * Rewrite the note: delete every inbox line whose URL was processed, then
 * append the new tasks to the queue section.
 *
 * The duplicate check happens here as well as before tagging, and this is the
 * one that counts: `data` is the note's contents at the instant of writing, so
 * a task that arrived from another device while this run was fetching pages is
 * visible here. The earlier check only saves work; this one makes the promise.
 */
export function applyChanges(
	data: string,
	items: ProcessedItem[],
	processedUrls: Set<string>,
	settings: ReadingQueueSettings,
	dueDate: string,
): ApplyResult {
	let lines = data.split("\n");

	const inbox = findSection(lines, settings.inboxHeading);
	if (!inbox) return { text: data, outcome: { written: [], skipped: [] } };

	const queued = queuedUrls(lines, settings.queueHeading);
	const written = items.filter((item) => !queued.has(item.url));
	const skipped = items.filter((item) => queued.has(item.url)).map((item) => item.url);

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
		if (!inboxNow) return { text: lines.join("\n"), outcome: { written: [], skipped } };
		lines.splice(inboxNow.headingIndex, 0, `## ${settings.queueHeading}`, "");
		queue = findSection(lines, settings.queueHeading);
	}
	if (!queue) return { text: lines.join("\n"), outcome: { written: [], skipped } };

	const taskLines = written.map((item) => buildTaskLine(item, dueDate));
	return {
		text: appendToSection(lines, queue, taskLines).join("\n"),
		outcome: { written, skipped },
	};
}

function idle(message: string): RunSummary {
	return {
		processed: 0,
		tagme: 0,
		borderline: 0,
		duplicates: 0,
		caughtUp: 0,
		idle: true,
		message,
	};
}
