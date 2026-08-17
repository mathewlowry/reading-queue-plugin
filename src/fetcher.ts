/**
 * Fetching a shared URL for its title and a text excerpt.
 *
 * Uses Obsidian's `requestUrl` rather than `fetch` or `node-fetch`: it works on
 * mobile as well as desktop, and it isn't subject to browser CORS rules.
 */

import { requestUrl } from "obsidian";
import { FetchedPage } from "./types";

const MAX_CONTENT_CHARS = 2000;
const USER_AGENT = "Mozilla/5.0 (compatible; ObsidianReadingQueue/0.1)";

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
			return { title: url, content: "", ok: false };
		}

		const html = response.text;
		return {
			title: extractTitle(html) ?? url,
			content: extractText(html),
			ok: true,
		};
	} catch {
		return { title: url, content: "", ok: false };
	}
}

/** Prefer the og:title meta tag, then <title>, then the first <h1>. */
export function extractTitle(html: string): string | null {
	const ogTitle =
		/<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']+)["']/i.exec(html) ??
		/<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:title["']/i.exec(html);
	if (ogTitle) {
		const value = decodeEntities(ogTitle[1]).trim();
		if (value) return value;
	}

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

/** Crude but dependency-free body text extraction, capped for the API call. */
export function extractText(html: string): string {
	const body = html
		.replace(/<script[\s\S]*?<\/script>/gi, " ")
		.replace(/<style[\s\S]*?<\/style>/gi, " ")
		.replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
		.replace(/<head[\s\S]*?<\/head>/gi, " ");

	return decodeEntities(stripTags(body))
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, MAX_CONTENT_CHARS);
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
