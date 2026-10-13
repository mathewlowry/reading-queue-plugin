/**
 * Converting the v1 back catalogue to v2.
 *
 * A v1 reading-queue item is a task line whose link points straight out to the
 * web. A v2 item points at a note in the reading-queue folder that holds the
 * clipped article, with the original URL riding along as a second link. This
 * turns the first into the second, for every item created before v2 existed.
 *
 * Design and the decisions behind it:
 * `projects/MyHub/planning/reading queue v1 to v2 migration.md`.
 *
 * Three things here are load-bearing:
 *
 * - **Three commands, not one.** Creating the notes only adds files; rewriting
 *   the task lines edits nineteen historical daily notes; re-tagging spends
 *   money on an API. They fail in different ways and deserve to be run, and
 *   inspected, separately. Pass 1 can be thrown away by deleting a folder.
 * - **The daily-notes folder is the fence.** Not the queue heading. Some items
 *   were added by hand elsewhere in a daily note, so the scan covers the whole
 *   file — but never a file outside that folder. A scan by "any `#readme` task
 *   line" would also have rewritten worked examples inside the design docs and
 *   two lines pasted out of the Tasks plugin's UI in `tpp.md`.
 * - **Tags are reused verbatim, so nothing here calls Claude.** The tags on
 *   these lines were judged weeks ago, some of them by hand — `#post/linkedin`
 *   is not a tag the tagger can produce. Re-deriving them would be slower,
 *   cost money, and occasionally disagree with a decision already made.
 */

import { App, TFile, TFolder, moment, normalizePath } from "obsidian";
import { fetchPage } from "./fetcher";
import { createResourceNote, indexNotesByUrl } from "./noteCreator";
import { dropAncestorTags, loadProjectTags, suggestTags } from "./tagger";
import { READ_TAG, TAGME_TAG, sanitiseTitle } from "./taskCreator";
import { chooseTitle } from "./titles";
import { ProcessedItem, ReadingQueueSettings } from "./types";

/**
 * Pause between fetches. Nothing here is urgent and 80-odd requests in a burst
 * is rude to small sites, several of which are personal blogs.
 */
const FETCH_DELAY_MS = 700;

/** `YYYY-MM-DD.md`, which is what makes a file in the folder a daily note. */
const DAILY_NOTE_NAME = /^(\d{4}-\d{2}-\d{2})\.md$/;

/** A markdown task line, ticked or not. */
const TASK_LINE = /^\s*-\s*\[[^\]]\]\s+/;

/** `[label](https://...)`, capturing both halves. */
const MARKDOWN_LINK = /\[([^\]]*)\]\((\s*https?:\/\/[^\s)]+?)\s*\)/;

/** A URL sitting on the line with no markdown around it. */
const BARE_URL = /https?:\/\/[^\s<>"'`\]]+/;

/** Trailing punctuation that belongs to the sentence, not the URL. */
const TRAILING_PUNCTUATION = /[.,;:!?)\]}>"'*]+$/;

/** A hashtag, including the hierarchical ones. */
const TAG_PATTERN = /(^|\s)(#[A-Za-z0-9_][A-Za-z0-9_/-]*)/g;

/**
 * `#readme` as a whole tag. Built once: it is tested against every line of every
 * daily note, and `#readmelater` is not the same tag.
 */
const HAS_READ_TAG = new RegExp(`(^|\\s)${READ_TAG}(\\s|$)`);

/** Where pre-migration copies of the daily notes go, under the notes folder. */
const BACKUP_FOLDER = "_migration-backup";

/** What the note body says when there was nothing to clip at all. */
const NO_CONTENT_MARKER = "No content could be clipped";

/** One v1 item, located precisely enough to rewrite in place. */
export interface V1Item {
	/** Vault path of the daily note holding it. */
	file: string;
	/** The daily note's date, which becomes the note's date. */
	date: string;
	lineIndex: number;
	line: string;
	url: string;
	/** The exact substring to replace: the whole markdown link, or the URL. */
	linkStart: number;
	linkEnd: number;
	/** The link's label, when it has one. Null for a bare URL. */
	label: string | null;
	/** Tags on the line, `#readme` excluded, in the order they appear. */
	tags: string[];
	/**
	 * True when the URL has a word character jammed against its front — the
	 * 2026-08-18 line reading `inhttps://www.404media.co/...`. The URL still
	 * fetches, but the stray letters stay on the line after the rewrite, so the
	 * report flags it for a human.
	 */
	glued: boolean;
}

/** What happened to one item in pass 1. */
export interface ClipRow {
	item: V1Item;
	outcome: "clipped" | "short post" | "no body" | "already had a note" | "fetch failed" | "note failed";
	title: string;
	chars: number;
	notePath: string | null;
}

/** What happened to one item in pass 2. */
export interface RewriteRow {
	item: V1Item;
	outcome: "rewritten" | "no note yet";
	notePath: string | null;
}

/** What happened to one note in pass 3. */
export interface RetagRow {
	notePath: string;
	url: string;
	outcome: "tagged" | "nothing fitted" | "no text to judge" | "failed";
	tags: string[];
}

export interface MigrationSummary {
	message: string;
	reportPath: string | null;
}

// ---------------------------------------------------------------------------
// Finding the items
// ---------------------------------------------------------------------------

/** Every daily note in the folder, oldest first. */
function dailyNotes(app: App, folder: string): { file: TFile; date: string }[] {
	const clean = normalizePath(folder.replace(/\/+$/, ""));
	const prefix = `${clean}/`;
	const out: { file: TFile; date: string }[] = [];

	for (const file of app.vault.getMarkdownFiles()) {
		if (!file.path.startsWith(prefix)) continue;
		const match = DAILY_NOTE_NAME.exec(file.name);
		if (match) out.push({ file, date: match[1] });
	}

	out.sort((a, b) => a.date.localeCompare(b.date));
	return out;
}

/** Tags on a line, `#readme` removed. */
function tagsOn(line: string): string[] {
	const tags: string[] = [];
	TAG_PATTERN.lastIndex = 0;

	let match: RegExpExecArray | null;
	while ((match = TAG_PATTERN.exec(line)) !== null) {
		const tag = match[2];
		if (tag !== READ_TAG && !tags.includes(tag)) tags.push(tag);
	}

	return tags;
}

/**
 * The v1 items on one note's lines.
 *
 * A line qualifies when it is a task, carries `#readme`, holds an `http(s)` link
 * and has no wikilink. That last condition is what makes the whole migration
 * safe to re-run: the moment a line has been converted it contains `[[`, so it
 * is never seen again.
 */
export function findV1Items(lines: string[], file: string, date: string): V1Item[] {
	const items: V1Item[] = [];

	lines.forEach((line, lineIndex) => {
		if (!TASK_LINE.test(line)) return;
		if (!HAS_READ_TAG.test(line)) return;
		if (line.includes("[[")) return;

		const markdown = MARKDOWN_LINK.exec(line);
		let url: string;
		let linkStart: number;
		let linkEnd: number;
		let label: string | null;

		if (markdown && markdown.index !== undefined) {
			url = markdown[2].trim();
			linkStart = markdown.index;
			linkEnd = markdown.index + markdown[0].length;
			label = markdown[1].trim() || null;
		} else {
			const bare = BARE_URL.exec(line);
			if (!bare || bare.index === undefined) return;
			const trimmed = bare[0].replace(TRAILING_PUNCTUATION, "");
			if (!trimmed) return;
			url = trimmed;
			linkStart = bare.index;
			linkEnd = bare.index + trimmed.length;
			label = null;
		}

		const before = linkStart > 0 ? line[linkStart - 1] : " ";

		items.push({
			file,
			date,
			lineIndex,
			line,
			url,
			linkStart,
			linkEnd,
			label,
			tags: tagsOn(line),
			glued: /[A-Za-z]/.test(before),
		});
	});

	return items;
}

/** Every v1 item in the daily-notes folder, oldest note first. */
export async function collectV1Items(
	app: App,
	settings: ReadingQueueSettings,
): Promise<V1Item[]> {
	const items: V1Item[] = [];

	for (const { file, date } of dailyNotes(app, settings.dailyNotesFolder)) {
		const lines = (await app.vault.read(file)).split("\n");
		items.push(...findV1Items(lines, file.path, date));
	}

	return items;
}

// ---------------------------------------------------------------------------
// Pass 0 — preview. Touches nothing at all, not even the network.
// ---------------------------------------------------------------------------

/**
 * List what the migration would convert, and write it to a report.
 *
 * Worth its own command because the expensive question — "is it looking at the
 * right lines?" — can be answered for free. Everything after this either spends
 * a few minutes fetching pages or edits notes going back three weeks; this says
 * what it would touch before either of those happens.
 */
export async function previewV1Items(
	app: App,
	settings: ReadingQueueSettings,
): Promise<MigrationSummary> {
	const items = await collectV1Items(app, settings);
	if (items.length === 0) {
		return { message: "Reading queue: no v1 items found", reportPath: null };
	}

	const known = indexNotesByUrl(app, settings.notesFolder);
	const lines = ["| Date | Note | Has a title | Already clipped | Line |", "|---|---|---|---|---|"];

	for (const item of items) {
		const flag = item.glued ? " ⚠️" : "";
		lines.push(
			`| ${item.date} | ${item.file.split("/").pop()} | ${item.label ? "yes" : "**no**"} |` +
				` ${known.has(item.url) ? "yes" : "no"} | \`${item.line.trim()}\`${flag} |`,
		);
	}

	const bare = items.filter((item) => !item.label).length;
	const clipped = items.filter((item) => known.has(item.url)).length;
	const files = new Set(items.map((item) => item.file)).size;

	lines.push(
		"",
		`**${items.length} items across ${files} daily notes.**`,
		`- without a title on the line, so the title comes from the page: ${bare}`,
		`- already have a note, so pass 1 will skip them: ${clipped}`,
		`- lines with stray text against the URL, worth a look: ${items.filter((i) => i.glued).length}`,
	);

	const reportPath = await writeReport(app, settings, "pass 0 preview", lines.join("\n"));

	return {
		message: `Reading queue: ${items.length} v1 items across ${files} notes — see the report in ${settings.notesFolder}`,
		reportPath,
	};
}

// ---------------------------------------------------------------------------
// Pass 1 — create the notes. Adds files, changes nothing.
// ---------------------------------------------------------------------------

export async function createNotesForV1Items(
	app: App,
	settings: ReadingQueueSettings,
	onProgress: (done: number, total: number) => void,
): Promise<MigrationSummary> {
	const items = await collectV1Items(app, settings);
	if (items.length === 0) {
		return { message: "Reading queue: no v1 items left to convert", reportPath: null };
	}

	const known = indexNotesByUrl(app, settings.notesFolder);
	const rows: ClipRow[] = [];
	let done = 0;

	for (const item of items) {
		done += 1;
		onProgress(done, items.length);

		const existing = known.get(item.url);
		if (existing) {
			rows.push({
				item,
				outcome: "already had a note",
				title: "",
				chars: 0,
				notePath: existing.replace(/\.md$/, ""),
			});
			continue;
		}

		const page = await fetchPage(item.url, settings);
		const title = chooseTitle(item.label, page.title, item.url);

		// `tagged: true` with the line's own tags: this is not a tagging run, it
		// is a transcription of a judgement already made. An item that carried no
		// project tag still lands as #tagme, exactly as it reads today.
		const processed: ProcessedItem = {
			url: item.url,
			title,
			tags: item.tags,
			tagged: true,
			confidence: "high",
			notePath: null,
		};

		const notePath = await createResourceNote(app, settings, processed, page, item.date);

		if (notePath) known.set(item.url, `${notePath}.md`);

		rows.push({
			item,
			outcome: !notePath
				? "note failed"
				: !page.ok
					? "fetch failed"
					: page.markdown
						? "clipped"
						: page.description.trim()
							? "short post"
							: "no body",
			title,
			chars: page.markdown.length,
			notePath,
		});

		if (settings.debug) {
			console.log(`[reading-queue] migrate ${item.url}`, {
				from: item.file,
				title,
				fetched: page.ok,
				clippedChars: page.markdown.length,
				notePath,
			});
		}

		await pause(FETCH_DELAY_MS);
	}

	const reportPath = await writeReport(app, settings, "pass 1 create notes", clipReport(rows));
	const written = rows.filter((row) => row.notePath && row.outcome !== "already had a note").length;
	const thin = rows.filter((row) => row.outcome === "short post" || row.outcome === "no body").length;

	return {
		message: `Reading queue: wrote ${written} note${written === 1 ? "" : "s"}, ${thin} without an article body. Report in ${settings.notesFolder}`,
		reportPath,
	};
}

// ---------------------------------------------------------------------------
// Pass 2 — rewrite the task lines. This is the one that edits your notes.
// ---------------------------------------------------------------------------

export async function rewriteV1TaskLines(
	app: App,
	settings: ReadingQueueSettings,
): Promise<MigrationSummary> {
	const known = indexNotesByUrl(app, settings.notesFolder);
	const rows: RewriteRow[] = [];
	let filesTouched = 0;

	for (const { file, date } of dailyNotes(app, settings.dailyNotesFolder)) {
		const before = await app.vault.read(file);
		const items = findV1Items(before.split("\n"), file.path, date);
		if (items.length === 0) continue;

		const convertible = items.filter((item) => known.has(item.url));
		for (const item of items) {
			const notePath = known.get(item.url);
			rows.push({
				item,
				outcome: notePath ? "rewritten" : "no note yet",
				notePath: notePath ? notePath.replace(/\.md$/, "") : null,
			});
		}
		if (convertible.length === 0) continue;

		await backupNote(app, settings, file);

		// Re-found inside `process` rather than reusing the line indices above:
		// `data` is the file at the instant of writing, and on a synced vault that
		// is not guaranteed to be what we just read.
		await app.vault.process(file, (data) =>
			rewriteLines(data, file.path, date, known),
		);
		filesTouched += 1;
	}

	if (rows.length === 0) {
		return { message: "Reading queue: no v1 items left to rewrite", reportPath: null };
	}

	const reportPath = await writeReport(app, settings, "pass 2 rewrite task lines", rewriteReport(rows));
	const rewritten = rows.filter((row) => row.outcome === "rewritten").length;
	const pending = rows.length - rewritten;
	const suffix = pending > 0 ? `, ${pending} still without a note` : "";

	return {
		message: `Reading queue: rewrote ${rewritten} task line${rewritten === 1 ? "" : "s"} across ${filesTouched} note${filesTouched === 1 ? "" : "s"}${suffix}`,
		reportPath,
	};
}

/**
 * Replace each v1 link with a link to its note.
 *
 * Replacements run back to front so that an earlier one cannot shift the
 * position of a later one. Only the link is touched: the checkbox, the tags,
 * the due date, any completion date and the indentation are all left exactly as
 * they were, because they are outside the replaced span.
 */
export function rewriteLines(
	data: string,
	file: string,
	date: string,
	known: Map<string, string>,
): string {
	const lines = data.split("\n");
	const items = findV1Items(lines, file, date);

	for (const item of items.slice().reverse()) {
		const notePath = known.get(item.url);
		if (!notePath) continue;

		const target = notePath.replace(/\.md$/, "");
		const alias = sanitiseTitle(item.label ?? basenameTitle(target));
		const replacement = `[[${target}|${alias}]] ([source](${item.url}))`;
		const line = lines[item.lineIndex];

		lines[item.lineIndex] =
			line.slice(0, item.linkStart) + replacement + line.slice(item.linkEnd);
	}

	return lines.join("\n");
}

/** The title part of `reading queue/2026-08-18 Something.md`. */
function basenameTitle(path: string): string {
	const name = path.split("/").pop() ?? path;
	return name.replace(/^\d{4}-\d{2}-\d{2}\s+/, "");
}

/**
 * Copy a daily note into the backup folder before it is changed.
 *
 * **An existing backup is never overwritten.** The point of the copy is to hold
 * the note as it was before any of this ran; a second pass writing over it with
 * a half-migrated version would quietly destroy the only thing protecting the
 * originals.
 *
 * **Saved as `.md.bak`, not `.md`, and that is not cosmetic.** The first version
 * of this wrote plain `.md` copies, and every backed-up daily note went straight
 * into Obsidian's markdown index — so the Tasks queries in `reading queue.md`
 * and in every daily note found each migrated task twice: once in its real note
 * and once in the backup. A file inside the vault is a file the whole vault can
 * see. The extension is what keeps a copy out of the index while leaving it
 * readable, syncable, and one rename away from being a note again.
 */
async function backupNote(
	app: App,
	settings: ReadingQueueSettings,
	file: TFile,
): Promise<void> {
	const folder = normalizePath(
		`${settings.notesFolder.replace(/\/+$/, "")}/${BACKUP_FOLDER}`,
	);
	await ensureFolder(app, folder);

	const target = normalizePath(`${folder}/${file.name}.bak`);
	if (app.vault.getAbstractFileByPath(target)) return;

	await app.vault.create(target, await app.vault.read(file));
}

// ---------------------------------------------------------------------------
// Pass 3 — re-tag the #tagme items, now that there is text to judge them by.
// ---------------------------------------------------------------------------

export async function retagTagmeNotes(
	app: App,
	settings: ReadingQueueSettings,
	onProgress: (done: number, total: number) => void,
): Promise<MigrationSummary> {
	const folder = normalizePath(settings.notesFolder.replace(/\/+$/, ""));
	const prefix = `${folder}/`;

	const candidates = app.vault.getMarkdownFiles().filter((file) => {
		if (!file.path.startsWith(prefix)) return false;
		const fm = app.metadataCache.getFileCache(file)?.frontmatter;
		const tags = fm?.tags;
		return Array.isArray(tags) && tags.length === 1 && tags[0] === "tagme";
	});

	if (candidates.length === 0) {
		return { message: "Reading queue: nothing tagged #tagme in the notes folder", reportPath: null };
	}

	const projectTags = await loadProjectTags(app, settings.projectTagsPath);
	if (projectTags.length === 0) {
		return { message: `Reading queue: no project tags found at ${settings.projectTagsPath}`, reportPath: null };
	}

	const rows: RetagRow[] = [];
	let done = 0;

	for (const file of candidates) {
		done += 1;
		onProgress(done, candidates.length);

		const text = await app.vault.read(file);
		const fm = app.metadataCache.getFileCache(file)?.frontmatter;
		const url = typeof fm?.target_url === "string" ? fm.target_url : (fm?.url as string) ?? "";
		const title = typeof fm?.title === "string" ? fm.title : basenameTitle(file.path);
		const body = bodyText(text);

		// Nothing was clipped and the page never described itself, so this run
		// would be asking the same question that produced #tagme in the first
		// place. Skipping saves the call and the disappointment.
		if (!body) {
			rows.push({ notePath: file.path, url, outcome: "no text to judge", tags: [] });
			continue;
		}

		const result = await suggestTags(settings, projectTags, {
			url,
			title,
			description: "",
			content: body.slice(0, 2000),
			shell: false,
		});

		if (!result.ok) {
			rows.push({ notePath: file.path, url, outcome: "failed", tags: [] });
			continue;
		}

		const tags = dropAncestorTags(result.tags);
		if (tags.length === 0) {
			rows.push({ notePath: file.path, url, outcome: "nothing fitted", tags: [] });
			continue;
		}

		await app.vault.process(file, (data) => replaceFrontmatterTags(data, tags));
		await retagTaskLines(app, settings, file.path.replace(/\.md$/, ""), tags);

		rows.push({ notePath: file.path, url, outcome: "tagged", tags });
	}

	const reportPath = await writeReport(app, settings, "pass 3 re-tag", retagReport(rows));
	const tagged = rows.filter((row) => row.outcome === "tagged").length;

	return {
		message: `Reading queue: re-tagged ${tagged} of ${rows.length} #tagme item${rows.length === 1 ? "" : "s"}`,
		reportPath,
	};
}

/**
 * The readable text of a note, or empty when there is none.
 *
 * Frontmatter is dropped, and so is a note whose body is only the "no content"
 * warning. A short post's own text lives in the description line, which is kept:
 * two sentences of a Bluesky post are thin, but they are still evidence, and
 * they are what a human would judge the tag on too.
 */
export function bodyText(text: string): string {
	const withoutFrontmatter = text.replace(/^---\n[\s\S]*?\n---\n/, "");
	if (withoutFrontmatter.includes(NO_CONTENT_MARKER)) return "";

	return withoutFrontmatter
		.split("\n")
		.filter((line) => !line.startsWith("#") && !line.startsWith(">") && line.trim() !== "---")
		.join("\n")
		.trim();
}

/** Swap the `tags:` line in the frontmatter for a new set. Bare, no `#`. */
export function replaceFrontmatterTags(data: string, tags: string[]): string {
	const bare = tags.map((tag) => tag.replace(/^#/, ""));
	return data.replace(/^(---\n[\s\S]*?)^tags:.*$/m, `$1tags: [${bare.join(", ")}]`);
}

/**
 * Replace `#tagme` with the real tags on any task line pointing at this note.
 *
 * Without this the note and its task would disagree, and a search for what still
 * needs tagging would give two different answers depending on which one you
 * searched — the same reasoning that made the note mirror the task line at all.
 */
async function retagTaskLines(
	app: App,
	settings: ReadingQueueSettings,
	notePath: string,
	tags: string[],
): Promise<void> {
	const needle = `[[${notePath}|`;

	for (const { file } of dailyNotes(app, settings.dailyNotesFolder)) {
		const text = await app.vault.read(file);
		if (!text.includes(needle)) continue;

		await app.vault.process(file, (data) =>
			data
				.split("\n")
				.map((line) =>
					line.includes(needle)
						? line.replace(
								new RegExp(`(^|\\s)${TAGME_TAG}(\\s|$)`),
								`$1${tags.join(" ")}$2`,
							)
						: line,
				)
				.join("\n"),
		);
	}
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

function clipReport(rows: ClipRow[]): string {
	const lines = [
		"| Date | Outcome | Chars | Title | Source |",
		"|---|---|---|---|---|",
	];

	for (const row of rows) {
		const flag = row.item.glued ? " ⚠️ stray text before the URL" : "";
		lines.push(
			`| ${row.item.date} | ${row.outcome}${flag} | ${row.chars || ""} | ${row.title || ""} | ${row.item.url} |`,
		);
	}

	const failures = rows.filter(
		(row) => row.outcome === "fetch failed" || row.outcome === "note failed",
	);
	const thin = rows.filter((row) => row.outcome === "short post" || row.outcome === "no body");

	lines.push("", `**${rows.length} items.**`);
	lines.push(`- clipped with an article body: ${rows.filter((r) => r.outcome === "clipped").length}`);
	lines.push(`- short posts, text is in the summary line: ${rows.filter((r) => r.outcome === "short post").length}`);
	lines.push(`- no body at all: ${rows.filter((r) => r.outcome === "no body").length}`);
	lines.push(`- already had a note: ${rows.filter((r) => r.outcome === "already had a note").length}`);
	lines.push(`- failed: ${failures.length}`);

	if (thin.length > 0 || failures.length > 0) {
		lines.push(
			"",
			"The notes without an article body are still valid hub items — the frontmatter",
			"is complete and the original link is there. Clip the text by hand if you want it.",
		);
	}

	return lines.join("\n");
}

function rewriteReport(rows: RewriteRow[]): string {
	const lines = ["| Date | Outcome | Note | Source |", "|---|---|---|---|"];

	for (const row of rows) {
		const flag = row.item.glued ? " ⚠️ check this line by hand" : "";
		lines.push(
			`| ${row.item.date} | ${row.outcome}${flag} | ${row.notePath ?? ""} | ${row.item.url} |`,
		);
	}

	const glued = rows.filter((row) => row.item.glued);
	if (glued.length > 0) {
		lines.push(
			"",
			"⚠️ Some lines had text jammed against the front of the URL (a typo, e.g.",
			"`inhttps://...`). The link was replaced correctly but the stray letters are",
			"still sitting on the line. Worth a glance.",
		);
	}

	return lines.join("\n");
}

function retagReport(rows: RetagRow[]): string {
	const lines = ["| Outcome | Tags | Note |", "|---|---|---|"];
	for (const row of rows) {
		lines.push(`| ${row.outcome} | ${row.tags.join(" ")} | ${row.notePath} |`);
	}
	return lines.join("\n");
}

/** Write a report into the notes folder and return its path. */
async function writeReport(
	app: App,
	settings: ReadingQueueSettings,
	kind: string,
	body: string,
): Promise<string | null> {
	try {
		const folder = normalizePath(settings.notesFolder.replace(/\/+$/, ""));
		await ensureFolder(app, folder);

		const stamp = moment().format("YYYY-MM-DD HHmm");
		const path = normalizePath(`${folder}/_migration report ${kind} ${stamp}.md`);

		const header = [
			`# Migration report — ${kind}`,
			"",
			`Run ${moment().format("YYYY-MM-DD HH:mm")}.`,
			"",
		].join("\n");

		await app.vault.create(path, `${header}${body}\n`);
		return path;
	} catch (error) {
		console.error("[reading-queue] could not write migration report", error);
		return null;
	}
}

// ---------------------------------------------------------------------------
// Small shared helpers
// ---------------------------------------------------------------------------

async function ensureFolder(app: App, folder: string): Promise<void> {
	const existing = app.vault.getAbstractFileByPath(folder);
	if (existing instanceof TFolder) return;
	if (existing) throw new Error(`${folder} exists but is not a folder`);
	await app.vault.createFolder(folder);
}

function pause(ms: number): Promise<void> {
	return new Promise((resolve) => window.setTimeout(resolve, ms));
}
