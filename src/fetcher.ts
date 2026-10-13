/**
 * Fetching a shared URL for its title, summary, a text excerpt, and the whole
 * article as markdown.
 *
 * Uses Obsidian's `requestUrl` rather than `fetch` or `node-fetch`: it works on
 * mobile as well as desktop, and it isn't subject to browser CORS rules.
 *
 * Extraction is Defuddle — the library Obsidian's own Web Clipper uses, split
 * out by its author to run anywhere. The Clipper itself is a browser extension
 * and cannot be driven from inside Obsidian, but its engine can, and that is
 * what this does. The browser bundle is imported deliberately: the Node build
 * needs a DOM library and would force `isDesktopOnly: true`, which would cost
 * the phone.
 *
 * **The one thing Defuddle cannot do here.** The Clipper runs against a page
 * the browser has already rendered; we hand Defuddle the HTML as the server
 * sent it, before any JavaScript has run. For an article that is the same
 * document. For a client-rendered app — a Bluesky post, say — it is the
 * difference between the text and nothing at all. Those pages are flagged as
 * shells, exactly as before, and their notes carry a callout saying so rather
 * than pretending the resource was empty.
 *
 * The pre-Defuddle regex extraction is kept below as a fallback. It is cruder,
 * but it is proven, it costs nothing when unused, and it means a Defuddle
 * failure degrades the clip instead of losing the item.
 */

import { requestUrl } from "obsidian";
import Defuddle from "defuddle/full";
import { fetchBlueskyThread } from "./bluesky";
import { FetchedPage, ReadingQueueSettings } from "./types";

const MAX_CONTENT_CHARS = 2000;
const MAX_DESCRIPTION_CHARS = 500;
const USER_AGENT = "Mozilla/5.0 (compatible; ObsidianReadingQueue/0.1)";

/**
 * Below this many characters of body text, the page is treated as a shell: it
 * loaded, but its content is rendered client-side and we never see it. Chosen
 * to sit above the stray copyright line a shell usually carries, and well below
 * the length of even a short article.
 */
const SHELL_THRESHOLD_CHARS = 200;

/** Elements that are furniture rather than content, dropped wholesale. */
const FURNITURE_TAGS = ["nav", "header", "footer", "aside", "form"];

/** Class or id fragments that mark a container as furniture. */
const FURNITURE_HINT =
	/(^|[\s"'_-])(nav|menu|sidebar|cookie|consent|banner|footer|header|subscribe|newsletter|share|social|comment|related|promo|advert)/i;

/** What a failed fetch looks like. Every field empty, `ok` false. */
function failed(url: string): FetchedPage {
	return {
		title: url,
		description: "",
		content: "",
		markdown: "",
		author: "",
		published: "",
		siteName: "",
		image: "",
		shell: false,
		ok: false,
	};
}

/**
 * Fetch a page. Never throws: on any failure it returns the raw URL as the
 * title and empty content, so the item still becomes a task.
 */
export async function fetchPage(
	url: string,
	settings?: ReadingQueueSettings,
): Promise<FetchedPage> {
	try {
		const response = await requestUrl({
			url,
			method: "GET",
			throw: false,
			headers: { "User-Agent": USER_AGENT },
		});

		if (response.status >= 400 || !response.text) return failed(url);

		const html = response.text;

		// A Bluesky post: the page holds at most the post itself, but the
		// AppView holds the whole thread. The page is still read, for its
		// title, description and image; the thread replaces the body.
		const thread = settings
			? await fetchBlueskyThread(url, html, {
					hosts: settings.blueskyHosts,
					appView: settings.blueskyAppView,
					depth: settings.blueskyThreadDepth,
				})
			: null;
		if (thread) {
			return {
				title: extractTitle(html) || url,
				description: extractDescription(html) || "",
				content: excerptFrom(thread.markdown),
				markdown: thread.markdown,
				author: thread.author,
				published: thread.published,
				siteName: "Bluesky",
				image: extractImage(html, url),
				shell: false,
				ok: true,
			};
		}

		const clipped = clip(html, url);

		// The excerpt the tagger sees comes from the cleaned markdown when
		// there is any: same size as before, but article prose rather than
		// de-tagged HTML. Deliberately still capped at MAX_CONTENT_CHARS —
		// better input at the same cost, rather than a quietly bigger bill.
		const content = clipped
			? excerptFrom(clipped.markdown)
			: extractText(html);

		return {
			title: clipped?.title || extractTitle(html) || url,
			description: clipped?.description || extractDescription(html) || "",
			content,
			markdown: clipped?.markdown ?? "",
			author: clipped?.author ?? "",
			published: clipped?.published ?? "",
			siteName: clipped?.siteName ?? "",
			image: extractImage(html, url),
			shell: content.length < SHELL_THRESHOLD_CHARS,
			ok: true,
		};
	} catch {
		return failed(url);
	}
}

interface Clipped {
	title: string;
	description: string;
	markdown: string;
	author: string;
	published: string;
	siteName: string;
}

/**
 * Run Defuddle over the fetched HTML. Returns null — rather than throwing —
 * whenever anything at all goes wrong, so the caller falls back to the regex
 * path instead of losing the item.
 *
 * `DOMParser` is used rather than a Node DOM library because it exists in both
 * places Obsidian runs: the desktop app's renderer and the mobile webview.
 */
function clip(html: string, url: string): Clipped | null {
	try {
		if (typeof DOMParser === "undefined") return null;

		const doc = new DOMParser().parseFromString(html, "text/html");
		const result = new Defuddle(doc, { url, markdown: true }).parse();
		const markdown = (result.contentMarkdown || result.content || "").trim();
		if (!markdown) return null;

		return {
			title: clean(result.title),
			description: truncate(clean(result.description), MAX_DESCRIPTION_CHARS),
			markdown,
			author: clean(result.author),
			published: clean(result.published),
			siteName: clean(result.site),
		};
	} catch {
		return null;
	}
}

/** Defuddle's metadata fields are typed as strings but can arrive undefined. */
function clean(value: string | undefined | null): string {
	return (value ?? "").replace(/\s+/g, " ").trim();
}

/** The slice of the article the tagger is shown. */
function excerptFrom(markdown: string): string {
	return markdown.replace(/\s+/g, " ").trim().slice(0, MAX_CONTENT_CHARS);
}

/** Prefer the og:title meta tag, then <title>, then the first <h1>. */
export function extractTitle(html: string): string | null {
	const ogTitle = metaContent(html, "property", "og:title");
	if (ogTitle) return ogTitle;

	const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
	if (titleTag) {
		const value = decodeEntities(stripTags(titleTag[1])).replace(/\s+/g, " ").trim();
		if (value) return value;
	}

	const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
	if (h1) {
		const value = decodeEntities(stripTags(h1[1])).replace(/\s+/g, " ").trim();
		if (value) return value;
	}

	return null;
}

/**
 * The page's own one-line summary. Worth far more per character than the body
 * excerpt — it was written to describe the page, and it survives on
 * client-rendered apps whose body text never arrives.
 */
export function extractDescription(html: string): string | null {
	const candidates = [
		metaContent(html, "property", "og:description"),
		metaContent(html, "name", "description"),
		metaContent(html, "name", "twitter:description"),
	];

	for (const value of candidates) {
		if (value) return truncate(value, MAX_DESCRIPTION_CHARS);
	}
	return null;
}

/**
 * The page's lead image, as an absolute URL.
 *
 * `og:image` is what a page declares for exactly this purpose, so it is a far
 * better answer than the first `<img>` in the markup — which on most pages is a
 * logo. Resolved against the page URL because a relative `og:image` is legal and
 * a relative address is useless once it has left the page it came from.
 */
export function extractImage(html: string, pageUrl: string): string {
	const candidates = [
		metaContent(html, "property", "og:image"),
		metaContent(html, "name", "twitter:image"),
		metaContent(html, "property", "og:image:url"),
	];

	for (const value of candidates) {
		if (!value) continue;
		try {
			return new URL(value, pageUrl).toString();
		} catch {
			continue;
		}
	}

	return "";
}

/**
 * Crude but dependency-free body text extraction, capped for the API call.
 * Furniture is removed first so the cap is spent on article text: the first
 * 2000 characters of a raw page are usually the menu.
 */
export function extractText(html: string): string {
	const body = stripFurniture(html);

	return decodeEntities(stripTags(body))
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, MAX_CONTENT_CHARS);
}

/**
 * Remove scripts, styles, head, and navigation-ish containers.
 *
 * Container removal is regex-based and therefore approximate — it drops from an
 * opening tag to the *first* matching close tag, so a furniture element wrapping
 * nested elements of the same type loses only its opening portion. That errs
 * toward keeping text, which is the safe direction: an over-eager strip would
 * silently starve the tagger.
 */
export function stripFurniture(html: string): string {
	let out = html
		.replace(/<script[\s\S]*?<\/script>/gi, " ")
		.replace(/<style[\s\S]*?<\/style>/gi, " ")
		.replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
		.replace(/<head[\s\S]*?<\/head>/gi, " ")
		.replace(/<svg[\s\S]*?<\/svg>/gi, " ")
		.replace(/<!--[\s\S]*?-->/g, " ");

	for (const tag of FURNITURE_TAGS) {
		out = out.replace(new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}>`, "gi"), " ");
	}

	// Containers whose class or id looks like furniture.
	out = out.replace(
		/<(div|section|ul|ol)\b([^>]*)>([\s\S]*?)<\/\1>/gi,
		(whole: string, _tag: string, attrs: string) =>
			FURNITURE_HINT.test(attrs) ? " " : whole,
	);

	return out;
}

/** Read a meta tag's content by `property=` or `name=`, in either attribute order. */
function metaContent(html: string, attr: string, value: string): string | null {
	const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const patterns = [
		new RegExp(`<meta[^>]+${attr}=["']${escaped}["'][^>]*content=["']([^"']*)["']`, "i"),
		new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*${attr}=["']${escaped}["']`, "i"),
	];

	for (const pattern of patterns) {
		const match = pattern.exec(html);
		if (match) {
			const text = decodeEntities(match[1]).replace(/\s+/g, " ").trim();
			if (text) return text;
		}
	}
	return null;
}

function truncate(text: string, limit: number): string {
	return text.length > limit ? `${text.slice(0, limit).trimEnd()}…` : text;
}

function stripTags(input: string): string {
	return input.replace(/<[^>]*>/g, " ");
}

function decodeEntities(input: string): string {
	return input
		.replace(/&nbsp;/gi, " ")
		.replace(/&lt;/gi, "<")
		.replace(/&gt;/gi, ">")
		.replace(/&quot;/gi, '"')
		.replace(/&#0*39;/g, "'")
		.replace(/&#x0*27;/gi, "'")
		.replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(parseInt(code, 10)))
		.replace(/&amp;/gi, "&");
}
