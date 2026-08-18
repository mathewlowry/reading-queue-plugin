/**
 * Fetching a shared URL for its title, summary, and a text excerpt.
 *
 * Uses Obsidian's `requestUrl` rather than `fetch` or `node-fetch`: it works on
 * mobile as well as desktop, and it isn't subject to browser CORS rules.
 *
 * What the tagger gets is only as good as what comes out of here, so this does
 * three things beyond stripping tags: it lifts the page's own summary from the
 * meta tags, it removes navigation furniture before taking the excerpt (so the
 * excerpt is article text rather than menus and cookie banners), and it flags
 * pages that turn out to be empty JavaScript shells.
 */

import { requestUrl } from "obsidian";
import { FetchedPage } from "./types";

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

/**
 * Fetch a page. Never throws: on any failure it returns the raw URL as the
 * title and empty content, so the item still becomes a task.
 */
export async function fetchPage(url: string): Promise<FetchedPage> {
	try {
		const response = await requestUrl({
			url,
			method: "GET",
			throw: false,
			headers: { "User-Agent": USER_AGENT },
		});

		if (response.status >= 400 || !response.text) {
			return { title: url, description: "", content: "", shell: false, ok: false };
		}

		const html = response.text;
		const content = extractText(html);

		return {
			title: extractTitle(html) ?? url,
			description: extractDescription(html) ?? "",
			content,
			shell: content.length < SHELL_THRESHOLD_CHARS,
			ok: true,
		};
	} catch {
		return { title: url, description: "", content: "", shell: false, ok: false };
	}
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
