/**
 * Bluesky posts, clipped with their reply threads.
 *
 * A Bluesky post page is client-rendered. What the server sends `bsky.app` is
 * the root post's text in a `<noscript>`-style fallback and nothing else; what
 * it sends for a post on another AT Protocol front end, such as `mu.social`, is
 * an empty shell with meta tags. Neither holds a single reply, so no amount of
 * HTML extraction — Defuddle's own Bluesky extractor included, which expects a
 * page the browser has already rendered — can get the thread out of them.
 *
 * The thread is public data, though, and an AppView will hand it over as JSON:
 * `app.bsky.feed.getPostThread`. This module recognises a post URL, asks for
 * the thread, and renders it as markdown. Uses `requestUrl` like the rest of
 * the plugin, so it works on the phone too.
 *
 * Never throws. If anything goes wrong it returns null and the caller carries
 * on with the HTML clip, exactly as before this module existed.
 */

import { requestUrl } from "obsidian";

export interface BlueskyOptions {
	/** Hosts whose `/profile/<actor>/post/<rkey>` URLs are Bluesky posts. */
	hosts: string[];
	/** AppView base URL the thread is requested from. */
	appView: string;
	/** How many levels of replies to fetch below the post. 0 = the post alone. */
	depth: number;
}

export interface BlueskyThread {
	/** The thread as markdown, ready to be the note's body. */
	markdown: string;
	/** Display name and handle of the post's author. */
	author: string;
	/** When the post was written, as an ISO date (YYYY-MM-DD). */
	published: string;
	/** How many posts the markdown holds, the root included. */
	posts: number;
}

/** The API's own upper bound for `depth`. */
const MAX_DEPTH = 1000;

/** How many posts above a reply to include, so a reply clip has its context. */
const PARENT_HEIGHT = 10;

/**
 * The AT URI for a post, from either the page URL or the page's own
 * `at:canonical` meta tag. The tag is checked first because it is the page
 * telling us outright; the URL pattern covers front ends, like `bsky.app`,
 * that don't carry one.
 *
 * The URI may name the author by handle rather than DID. It is resolved
 * before use: `getPostThread` wants a DID.
 */
export function postUri(url: string, html: string, hosts: string[]): string | null {
	const canonical = /<meta[^>]+name=["']at:canonical["'][^>]*content=["'](at:\/\/[^"']+)["']/i.exec(html)
		?? /<meta[^>]+content=["'](at:\/\/[^"']+)["'][^>]*name=["']at:canonical["']/i.exec(html);
	if (canonical && /\/app\.bsky\.feed\.post\/[^/]+$/.test(canonical[1])) return canonical[1];

	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return null;
	}

	const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
	const known = hosts.map((h) => h.trim().toLowerCase().replace(/^www\./, "")).filter(Boolean);
	if (!known.includes(host)) return null;

	const match = /^\/profile\/([^/]+)\/post\/([^/?#]+)/.exec(parsed.pathname);
	if (!match) return null;

	return `at://${decodeURIComponent(match[1])}/app.bsky.feed.post/${match[2]}`;
}

/** Fetch and render the thread for a post URL, or null if it isn't one or it fails. */
export async function fetchBlueskyThread(
	url: string,
	html: string,
	options: BlueskyOptions,
): Promise<BlueskyThread | null> {
	try {
		const uri = postUri(url, html, options.hosts);
		if (!uri) return null;

		const base = options.appView.replace(/\/+$/, "");
		const resolved = await withDid(base, uri);
		if (!resolved) return null;

		const depth = Math.max(0, Math.min(MAX_DEPTH, Math.floor(options.depth) || 0));
		const response = await requestUrl({
			url:
				`${base}/xrpc/app.bsky.feed.getPostThread` +
				`?uri=${encodeURIComponent(resolved)}&depth=${depth}&parentHeight=${PARENT_HEIGHT}`,
			method: "GET",
			throw: false,
		});
		if (response.status >= 400) return null;

		const thread = response.json?.thread as ThreadNode | undefined;
		if (!thread?.post) return null;

		return render(thread);
	} catch {
		return null;
	}
}

/** Swap a handle in an AT URI for the DID it points at. */
async function withDid(base: string, uri: string): Promise<string | null> {
	const match = /^at:\/\/([^/]+)(\/.*)$/.exec(uri);
	if (!match) return null;
	if (match[1].startsWith("did:")) return uri;

	const response = await requestUrl({
		url: `${base}/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(match[1])}`,
		method: "GET",
		throw: false,
	});
	const did = response.status < 400 ? (response.json?.did as string | undefined) : undefined;
	return did ? `at://${did}${match[2]}` : null;
}

// --- Rendering ------------------------------------------------------------

/** The slice of the API's thread view this module reads. */
interface ThreadNode {
	$type?: string;
	post?: PostView;
	parent?: ThreadNode;
	replies?: ThreadNode[];
}

interface PostView {
	uri: string;
	author: { handle: string; displayName?: string };
	record: {
		text?: string;
		createdAt?: string;
		facets?: Facet[];
	};
	embed?: EmbedView;
	indexedAt?: string;
}

interface Facet {
	index: { byteStart: number; byteEnd: number };
	features: { $type: string; uri?: string; did?: string; tag?: string }[];
}

interface EmbedView {
	$type: string;
	images?: { alt?: string }[];
	external?: { uri: string; title?: string };
	record?: EmbedView | QuotedRecord;
	media?: EmbedView;
}

interface QuotedRecord {
	$type?: string;
	uri?: string;
	author?: { handle: string; displayName?: string };
	value?: { text?: string; facets?: Facet[] };
}

function render(thread: ThreadNode): BlueskyThread {
	const root = thread.post as PostView;
	const sections: string[] = [];
	let posts = 1;

	// Parents first, oldest at the top, so a clipped reply reads in order.
	const parents: PostView[] = [];
	for (let node = thread.parent; node; node = node.parent) {
		if (node.post) parents.unshift(node.post);
	}
	if (parents.length > 0) {
		sections.push("## In reply to");
		for (const post of parents) sections.push(renderPost(post));
		posts += parents.length;
		sections.push("## Post");
	}

	sections.push(renderPost(root));

	const replies = thread.replies ?? [];
	if (replies.length > 0) {
		sections.push("## Replies");
		for (const reply of replies) {
			const rendered: string[] = [];
			posts += renderReplies(reply, 0, rendered);
			sections.push(rendered.join("\n\n"));
		}
	}

	return {
		markdown: sections.join("\n\n"),
		author: authorName(root.author),
		published: (root.record.createdAt ?? root.indexedAt ?? "").slice(0, 10),
		posts,
	};
}

/**
 * Replies as nested blockquotes: one `>` per level. Returns how many posts it
 * rendered, so the caller can count without walking the tree twice.
 */
function renderReplies(node: ThreadNode, level: number, out: string[]): number {
	if (!node.post) {
		out.push(quote(`*[${unavailable(node.$type)}]*`, level));
		return 0;
	}

	out.push(quote(renderPost(node.post), level));
	let count = 1;
	for (const reply of node.replies ?? []) count += renderReplies(reply, level + 1, out);
	return count;
}

function renderPost(post: PostView): string {
	const date = (post.record.createdAt ?? post.indexedAt ?? "").slice(0, 10);
	const link = webUrl(post);
	const header = `**${authorName(post.author)}** · ${date} · [link](${link})`;

	const lines = [header, "", withFacets(post.record.text ?? "", post.record.facets)];
	const embed = renderEmbed(post.embed);
	if (embed) lines.push("", embed);

	return lines.join("\n").trim();
}

function quote(text: string, level: number): string {
	const prefix = "> ".repeat(level + 1);
	return text
		.split("\n")
		.map((line) => (prefix + line).trimEnd())
		.join("\n");
}

function unavailable(type: string | undefined): string {
	if (type?.endsWith("#blockedPost")) return "post from a blocked account";
	if (type?.endsWith("#notFoundPost")) return "post deleted or not found";
	return "post unavailable";
}

function authorName(author: { handle: string; displayName?: string }): string {
	const name = (author.displayName ?? "").trim();
	return name ? `${name} (@${author.handle})` : `@${author.handle}`;
}

/** The bsky.app address of a post: the one every Bluesky user can open. */
function webUrl(post: { uri?: string; author?: { handle: string } }): string {
	const rkey = (post.uri ?? "").split("/").pop() ?? "";
	return `https://bsky.app/profile/${post.author?.handle ?? ""}/post/${rkey}`;
}

/**
 * Restore the full addresses behind shortened links and mentions.
 *
 * Bluesky shows a long link as `example.com/some/pa...` and keeps the real
 * address in a facet, which points at the text by UTF-8 byte offset — not by
 * character, which is why this works on bytes.
 */
function withFacets(text: string, facets: Facet[] | undefined): string {
	if (!facets || facets.length === 0) return text;

	const bytes = new TextEncoder().encode(text);
	const decoder = new TextDecoder();
	const sorted = [...facets].sort((a, b) => a.index.byteStart - b.index.byteStart);

	let out = "";
	let cursor = 0;
	for (const facet of sorted) {
		const { byteStart, byteEnd } = facet.index;
		if (byteStart < cursor || byteEnd > bytes.length || byteEnd <= byteStart) continue;

		const label = decoder.decode(bytes.slice(byteStart, byteEnd));
		const link = facet.features.find((f) => f.$type.endsWith("#link"))?.uri;
		const mention = facet.features.find((f) => f.$type.endsWith("#mention"))?.did;

		out += decoder.decode(bytes.slice(cursor, byteStart));
		if (link) out += `[${label}](${link})`;
		else if (mention) out += `[${label}](https://bsky.app/profile/${mention})`;
		else out += label;
		cursor = byteEnd;
	}
	out += decoder.decode(bytes.slice(cursor));
	return out;
}

/** Link cards, quoted posts and images, as one or two lines under the post. */
function renderEmbed(embed: EmbedView | undefined): string {
	if (!embed) return "";
	const type = embed.$type ?? "";

	if (type.includes("embed.recordWithMedia")) {
		return [renderEmbed(embed.media), renderEmbed(embed.record as EmbedView)]
			.filter(Boolean)
			.join("\n\n");
	}

	if (type.includes("embed.images")) {
		const images = embed.images ?? [];
		const alts = images.map((i) => (i.alt ?? "").replace(/\s+/g, " ").trim()).filter(Boolean);
		const count = `${images.length} image${images.length === 1 ? "" : "s"}`;
		return alts.length > 0 ? `*[${count}: ${alts.join(" / ")}]*` : `*[${count}]*`;
	}

	if (type.includes("embed.video")) return "*[video]*";

	if (type.includes("embed.external") && embed.external) {
		const title = (embed.external.title ?? "").trim() || embed.external.uri;
		return `🔗 [${title}](${embed.external.uri})`;
	}

	if (type.includes("embed.record")) {
		const quoted = embed.record as QuotedRecord | undefined;
		if (quoted?.author && quoted.value) {
			const text = withFacets(quoted.value.text ?? "", quoted.value.facets).trim();
			return [
				`Quoting **${authorName(quoted.author)}** · [link](${webUrl(quoted)})`,
				...(text ? text.split("\n").map((line) => `> ${line}`) : []),
			].join("\n");
		}
		return "*[quoted post unavailable]*";
	}

	return "";
}
