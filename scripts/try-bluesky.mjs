// Run the Bluesky thread clipper outside Obsidian: node scripts/try-bluesky.mjs <post url> [depth]
// Bundles src/bluesky.ts with `obsidian` swapped for a fetch-based requestUrl, then prints the markdown.
import { build } from "esbuild";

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
const mod = await import("data:text/javascript;base64," + Buffer.from(out.outputFiles[0].text).toString("base64"));

const [url, depth = "6"] = process.argv.slice(2);
const html = await (await fetch(url)).text();
const thread = await mod.fetchBlueskyThread(url, html, { hosts: ["bsky.app", "mu.social"], appView: "https://public.api.bsky.app", depth: Number(depth) });
if (!thread) { console.log("NO THREAD"); process.exitCode = 1; } else {
	console.log(`author: ${thread.author} | published: ${thread.published} | posts: ${thread.posts}\n`);
	console.log(thread.markdown);
}
