/**
 * Writing one note per resource into the reading-queue folder.
 *
 * These notes are the point of the change: the queue stops being a list of
 * links and becomes a set of readable documents that both Mathew and an
 * assistant can work from without fetching anything.
 *
 * Two things here are load-bearing beyond "write a file":
 *
 * - **The folder is the duplicate index.** Every note records the resource URL
 *   in its frontmatter, so "have we already dealt with this link?" is answered
 *   by the folder rather than by the text of a task line. That is what makes it
 *   safe for the task to stop carrying the URL as its link target, and it holds
 *   across days and across devices, which the old check never did.
 * - **The template is a vault file, not code.** Obsidian's own templates use
 *   Templater syntax, which only runs when Obsidian inserts a template — a
 *   plugin writing a file directly cannot use one without depending on
 *   Templater. So the template here is plain markdown with `{{placeholders}}`:
 *   editable in the vault, no plugin dependency, and restructuring it needs no
 *   rebuild. A missing or unreadable template falls back to the default below
 *   rather than failing the clip.
 */

import { App, TFile, TFolder, normalizePath } from "obsidian";
import { FetchedPage, ProcessedItem, ReadingQueueSettings } from "./types";
import { needsManualTags, isBorderline, TAGME_TAG, LOW_CONFIDENCE_TAG } from "./taskCreator";

/** Cap on the filename portion, before the date prefix and the extension. */
const MAX_SLUG_CHARS = 80;

/**
 * Characters that cannot appear in a filename on Windows, plus the four that
 * break an Obsidian wikilink pointing at it. A note whose name contains those
 * is reachable only by an awkward markdown link, which defeats the purpose of
 * linking the task to it.
 */
const UNSAFE_FILENAME = /[<>:"/\\|?*\[\]#^]/g;

/** Control characters, which are legal in a title and never wanted in a name. */
// Built at runtime from char codes so this source file stays pure ASCII:
// an escape sequence written literally here does not survive every editor
// and toolchain it passes through, and a stray raw control byte in a regex
// is invisible in review.
const CONTROL_CHARS = new RegExp(
	"[" + String.fromCharCode(0) + "-" + String.fromCharCode(31) + String.fromCharCode(127) + "]",
	"g",
);

/**
 * Fields that land in the note's frontmatter. The template quotes them, so the
 * value only has to survive inside a double-quoted YAML scalar.
 */
const QUOTED_FIELDS = ["title", "author", "published", "site"];

/**
 * Used when `noteTemplatePath` points at nothing. Kept deliberately close to
 * what the vault template should say, so the fallback is a working note rather
 * than a degraded one.
 */
const DEFAULT_TEMPLATE = [
	"---",
	"type: like",
	"source: curated",
	'title: "{{title}}"',
	"target_url: {{url}}",
	"tags: {{tags}}",
	"visibility: private",
	"priority:",
	'author: "{{author}}"',
	'source_published: "{{published}}"',
	'site: "{{site}}"',
	"coverImage: {{image}}",
	"clipped: {{date}}",
	"---",
	"",
	"# {{title}}",
	"",
	"[Original]({{url}})",
	"",
	"{{description}}",
	"",
	"---",
	"",
	"{{content}}",
	"",
].join("\n");

/** What the body says when there was nothing to clip and nothing to say. */
const NO_CONTENT = [
	"> [!warning] No content could be clipped",
	"> The page was fetched but its text is rendered by JavaScript, which this",
	"> plugin does not run. Open the original and clip it by hand if you want",
	"> the text here.",
].join("\n");

/**
 * What the body says for a short-form post — a Bluesky or Mastodon post, say.
 *
 * These pages are client-rendered, so they used to get the warning above, printed
 * directly underneath the post's own text: the meta description of a Bluesky post
 * *is* the post. Saying nothing could be clipped, immediately below the thing that
 * had been clipped, was simply wrong.
 *
 * The description is not repeated here. The template already prints it above, and
 * a note carrying the same 200 characters twice reads worse than one that explains
 * itself once.
 */
const SHORT_POST = [
	"> [!note] Short post",
	"> This is a short-form post, and the text above is the whole of it. There is no",
	"> longer article to clip.",
].join("\n");

/**
 * The note's body: the clipped article, the short-post note, or the warning.
 *
 * A page counts as a short post when nothing could be extracted but the page did
 * describe itself — which is what a social post looks like from the outside.
 */
export function bodyFor(page: FetchedPage): string {
	if (page.markdown) return page.markdown;
	if (page.description.trim()) return SHORT_POST;
	return NO_CONTENT;
}

/**
 * Every resource URL already recorded in the notes folder, mapped to the note
 * holding it.
 *
 * Matching is exact, deliberately: the same rule the queue-line check has
 * always used. Treating `http://x.com/a` and `https://x.com/a/` as one URL
 * would dedup slightly better and would also, occasionally, silently discard a
 * link that genuinely differs. Exact matching fails in the safe direction.
 */
export function indexNotesByUrl(app: App, folder: string): Map<string, string> {
	const index = new Map<string, string>();
	const clean = normalizePath(folder.replace(/\/+$/, ""));
	if (!clean) return index;

	const prefix = `${clean}/`;

	for (const file of app.vault.getMarkdownFiles()) {
		if (!file.path.startsWith(prefix)) continue;

		// `target_url` since the 2026-09-03 rename. `url` is the key every note
		// clipped before then still carries, so the fallback is what keeps dedup
		// working against the back catalogue — without it, every old link looks new.
		const fm = app.metadataCache.getFileCache(file)?.frontmatter;
		const url = fm?.target_url ?? fm?.url;
		if (typeof url === "string" && url.length > 0 && !index.has(url)) {
			index.set(url, file.path);
		}
	}

	return index;
}

/**
 * Write the note for one item. Returns its path without the `.md`, ready to go
 * straight into a wikilink, or null when nothing could be written.
 *
 * Never throws. A clip is worth having and not worth losing a task over: if
 * this fails, the caller still builds a task pointing at the URL.
 */
export async function createResourceNote(
	app: App,
	settings: ReadingQueueSettings,
	item: ProcessedItem,
	page: FetchedPage,
	date: string,
): Promise<string | null> {
	try {
		const folder = normalizePath(settings.notesFolder.replace(/\/+$/, ""));
		if (!folder) return null;

		await ensureFolder(app, folder);

		const template = await loadTemplate(app, settings.noteTemplatePath);
		const body = fillTemplate(template, {
			title: item.title,
			url: item.url,
			tags: formatTags(item),
			author: page.author,
			published: page.published,
			site: page.siteName,
			image: page.image,
			description: page.description,
			date,
			content: bodyFor(page),
		});

		const path = await uniquePath(app, folder, date, item.title);
		await app.vault.create(path, body);

		return path.replace(/\.md$/, "");
	} catch (error) {
		console.error("[reading-queue] could not write resource note", item.url, error);
		return null;
	}
}

/** Create the folder if it isn't there. Existing folders are left alone. */
async function ensureFolder(app: App, folder: string): Promise<void> {
	const existing = app.vault.getAbstractFileByPath(folder);
	if (existing instanceof TFolder) return;
	if (existing) throw new Error(`${folder} exists but is not a folder`);

	await app.vault.createFolder(folder);
}

/** Read the template from the vault, or fall back to the built-in one. */
async function loadTemplate(app: App, path: string): Promise<string> {
	const trimmed = path.trim();
	if (!trimmed) return DEFAULT_TEMPLATE;

	const file = app.vault.getAbstractFileByPath(normalizePath(trimmed));
	if (!(file instanceof TFile)) return DEFAULT_TEMPLATE;

	try {
		const text = await app.vault.read(file);
		return text.trim() ? text : DEFAULT_TEMPLATE;
	} catch {
		return DEFAULT_TEMPLATE;
	}
}

/**
 * Substitute `{{name}}` placeholders.
 *
 * Done in a single pass over the template rather than one replace per field, so
 * that a value which itself contains something looking like a placeholder — an
 * article quoting `{{title}}`, say — is never re-substituted.
 *
 * Values destined for frontmatter are escaped for a double-quoted YAML scalar.
 * The body uses the same values, where an escaped quote is a cosmetic blemish
 * and a broken frontmatter block is not: a note whose YAML fails to parse is
 * invisible to Bases, to Dataview, and to the duplicate check that reads `url`
 * back out of it.
 */
export function fillTemplate(template: string, fields: Record<string, string>): string {
	return template.replace(/\{\{(\w+)\}\}/g, (whole, name: string) => {
		if (!(name in fields)) return whole;
		const value = fields[name];
		return QUOTED_FIELDS.includes(name) ? escapeYaml(value) : value;
	});
}

/** Make a value safe inside a double-quoted YAML scalar. */
export function escapeYaml(value: string): string {
	return value
		.replace(/\\/g, "\\\\")
		.replace(/"/g, '\\"')
		.replace(CONTROL_CHARS, " ")
		.replace(/\s+/g, " ")
		.trim();
}

/**
 * The note's tags, formatted as a YAML flow sequence.
 *
 * Mirrors the task line exactly, `#tagme` and `#low` included. The two could
 * have been allowed to differ — the note is not a task — but then a search for
 * everything still needing tags would answer differently depending on which of
 * the two you searched, and the honest answer is that they are the same item.
 * Obsidian stores tags without the leading `#`.
 */
export function formatTags(item: ProcessedItem): string {
	const tags = needsManualTags(item)
		? [TAGME_TAG]
		: isBorderline(item)
			? [...item.tags, LOW_CONFIDENCE_TAG]
			: item.tags;

	const bare = tags.map((tag) => tag.replace(/^#/, "")).filter((tag) => tag.length > 0);
	return `[${bare.join(", ")}]`;
}

/**
 * `<folder>/YYYY-MM-DD <title>.md`, with a numeric suffix if that name is
 * taken.
 *
 * Dated because titles collide and because a queue reads better in arrival
 * order; the title is kept human-readable rather than slugged to lower case,
 * to match how the rest of the vault is named.
 */
export async function uniquePath(
	app: App,
	folder: string,
	date: string,
	title: string,
): Promise<string> {
	const base = `${date} ${safeFilename(title)}`.trim();

	for (let n = 1; n < 100; n++) {
		const candidate = normalizePath(`${folder}/${n === 1 ? base : `${base} ${n}`}.md`);
		if (!app.vault.getAbstractFileByPath(candidate)) return candidate;
	}

	// A hundred notes sharing one title on one day is not a real situation, but
	// returning something unique beats looping forever.
	return normalizePath(`${folder}/${base} ${Date.now()}.md`);
}

/** Make a page title usable as a filename on every platform the vault syncs to. */
export function safeFilename(title: string): string {
	let name = title
		.replace(CONTROL_CHARS, " ")
		.replace(UNSAFE_FILENAME, " ")
		.replace(/\s+/g, " ")
		.trim();

	if (name.length > MAX_SLUG_CHARS) {
		name = name.slice(0, MAX_SLUG_CHARS).trimEnd();
	}

	// Windows rejects names ending in a dot or a space, and silently at that.
	name = name.replace(/[. ]+$/, "");

	return name || "untitled";
}
