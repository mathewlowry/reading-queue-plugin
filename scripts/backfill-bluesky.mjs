// Re-clip Bluesky post notes written before 0.6.0 with their reply threads.
//
//   node scripts/backfill-bluesky.mjs <vault> [--write]
//
// Without --write it only reports. For each note in <vault>/reading queue whose
// target_url is a Bluesky post and whose body is still the "Short post" callout,
// it replaces that callout with the thread, rendered by the plugin's own
// src/bluesky.ts. Frontmatter, title and description are left alone, except:
// an empty author / source_published is filled, and `stub` is removed from the
// note's tags and its #readme task line when the thread holds the post in full
// (a stub there meant the description had been cut short).
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";

const HOSTS = ["bsky.app", "mu.social"];
const APPVIEW = "https://public.api.bsky.app";
const DEPTH = 6;

const [vault, flag] = process.argv.slice(2);
if (!vault) {
	console.error("usage: node scripts/backfill-bluesky.mjs <vault> [--write]");
	process.exit(1);
}
const write = flag === "--write";

const shim = {
	name: "obsidian-shim",
	setup(b) {
		b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "shim" }));
		b.onLoad({ filter: /.*/, namespace: "shim" }, () => ({
			contents: `export async function requestUrl({ url, method, headers }) {
				const r = await fetch(url, { method, headers });
				const text = await r.text();
				let json; try { json = JSON.parse(text); } catch {}
				return { status: r.status, text, json };
			}`,
			loader: "js",
		}));
	},
};
const out = await build({ entryPoints: ["src/bluesky.ts"], bundle: true, write: false, format: "esm", platform: "node", plugins: [shim] });
const { fetchBlueskyThread } = await import("data:text/javascript;base64," + Buffer.from(out.outputFiles[0].text).toString("base64"));

const CALLOUT = /> \[!note\] Short post\r?\n> This is a short-form post, and the text above is the whole of it\. There is no\r?\n> longer article to clip\.\r?\n?/;
const POST_URL = /^target_url: (https:\/\/(?:bsky\.app|mu\.social)\/profile\/[^/\s]+\/post\/\S+)\s*$/m;

const queue = path.join(vault, "reading queue");
const daily = path.join(vault, "DWNP", "daily notes");
const unstubbed = [];
let done = 0, failed = 0;

for (const name of fs.readdirSync(queue).filter((n) => n.endsWith(".md")).sort()) {
	const file = path.join(queue, name);
	let text = fs.readFileSync(file, "utf8");
	const url = POST_URL.exec(text)?.[1];
	if (!url || !CALLOUT.test(text)) continue;

	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const thread = await fetchBlueskyThread(url, "", { hosts: HOSTS, appView: APPVIEW, depth: DEPTH });
	if (!thread) {
		console.log(`FAILED   ${name}`);
		failed++;
		continue;
	}

	text = text.replace(CALLOUT, thread.markdown.replace(/\n/g, eol) + eol);
	text = text.replace(/^author: ""\s*$/m, `author: "${thread.author.replace(/"/g, '\\"')}"`);
	text = text.replace(/^source_published: ""\s*$/m, `source_published: "${thread.published}"`);

	let note = "";
	if (/^tags: \[.*\bstub\b.*\]/m.test(text)) {
		text = text.replace(/^(tags: \[)(.*)(\])/m, (_, a, list, c) =>
			a + list.split(",").map((t) => t.trim()).filter((t) => t !== "stub").join(", ") + c);
		unstubbed.push(name.replace(/\.md$/, ""));
		note = "  (stub removed)";
	}

	console.log(`${String(thread.posts).padStart(3)} posts  ${name}${note}`);
	if (write) fs.writeFileSync(file, text, "utf8");
	done++;
}

// The same tag on the note's #readme task line, wherever that line is.
let lines = 0;
if (unstubbed.length > 0) {
	for (const name of fs.readdirSync(daily).filter((n) => n.endsWith(".md"))) {
		const file = path.join(daily, name);
		const before = fs.readFileSync(file, "utf8");
		const after = before.split("\n").map((line) => {
			if (!line.includes("#stub")) return line;
			if (!unstubbed.some((n) => line.includes(`[[reading queue/${n}|`) || line.includes(`[[reading queue/${n}]]`))) return line;
			lines++;
			console.log(`task line: ${name}`);
			return line.replace(/ #stub\b/, "");
		}).join("\n");
		if (write && after !== before) fs.writeFileSync(file, after, "utf8");
	}
}

console.log(`\n${done} re-clipped, ${failed} failed, ${unstubbed.length} unstubbed, ${lines} task lines${write ? "" : " — dry run, nothing written"}`);
