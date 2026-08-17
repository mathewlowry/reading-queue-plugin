/**
 * Asking Claude which of the user's project tags apply to a resource.
 *
 * Calls the Messages API over raw HTTP through Obsidian's `requestUrl`, rather
 * than the Anthropic SDK, which is Node-only and would break the plugin on
 * mobile. The reply is constrained by a JSON schema whose `enum` is the user's
 * own tag list, so the model cannot invent a tag that doesn't exist.
 */

import { App, TFile, requestUrl } from "obsidian";
import { ReadingQueueSettings, TagResult } from "./types";

const API_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";
const MAX_TOKENS = 512;

const SYSTEM_PROMPT =
	"You tag reading-queue resources against a fixed list of the user's project tags. " +
	"Return only tags that are clearly relevant to the resource. " +
	"An empty list is a correct and expected answer when nothing fits — never stretch for a match.";

/** Read the project tag list. Accepts any bullet or plain layout — it just harvests #tags. */
export async function loadProjectTags(app: App, path: string): Promise<string[]> {
	const file = app.vault.getAbstractFileByPath(path);
	if (!(file instanceof TFile)) return [];

	const raw = await app.vault.cachedRead(file);
	const found = raw.match(/#[A-Za-z0-9_\-/]+/g) ?? [];

	const seen = new Set<string>();
	const tags: string[] = [];
	for (const tag of found) {
		if (seen.has(tag)) continue;
		seen.add(tag);
		tags.push(tag);
	}
	return tags;
}

/**
 * Ask Claude for the relevant tags. Never throws: any failure comes back as
 * `ok: false`, which the caller turns into a #tagme task.
 */
export async function suggestTags(
	settings: ReadingQueueSettings,
	projectTags: string[],
	page: { url: string; title: string; content: string },
): Promise<TagResult> {
	if (!settings.apiKey) {
		return { tags: [], ok: false, error: "No API key configured" };
	}
	if (projectTags.length === 0) {
		return { tags: [], ok: false, error: "No project tags found" };
	}

	// The schema enum uses bare names; the leading # goes back on afterwards.
	const bareTags = projectTags.map((tag) => tag.replace(/^#/, ""));

	const body = {
		model: settings.model,
		max_tokens: MAX_TOKENS,
		system: SYSTEM_PROMPT,
		messages: [
			{
				role: "user",
				content:
					`Available project tags:\n${bareTags.map((t) => `- ${t}`).join("\n")}\n\n` +
					`Resource:\n` +
					`- URL: ${page.url}\n` +
					`- Title: ${page.title}\n` +
					`- Content excerpt: ${page.content || "(page could not be fetched)"}\n\n` +
					`Which of the available project tags is this resource relevant to?`,
			},
		],
		output_config: {
			format: {
				type: "json_schema",
				schema: {
					type: "object",
					properties: {
						tags: {
							type: "array",
							items: { type: "string", enum: bareTags },
						},
					},
					required: ["tags"],
					additionalProperties: false,
				},
			},
		},
	};

	try {
		const response = await requestUrl({
			url: API_URL,
			method: "POST",
			throw: false,
			headers: {
				"content-type": "application/json",
				"x-api-key": settings.apiKey,
				"anthropic-version": ANTHROPIC_VERSION,
			},
			body: JSON.stringify(body),
		});

		if (response.status !== 200) {
			return {
				tags: [],
				ok: false,
				error: `API returned ${response.status}: ${truncate(response.text)}`,
			};
		}

		const json = response.json as {
			content?: Array<{ type: string; text?: string }>;
			stop_reason?: string;
		};

		if (json.stop_reason === "refusal") {
			return { tags: [], ok: false, error: "Model declined to answer" };
		}

		const textBlock = (json.content ?? []).find(
			(block) => block.type === "text" && typeof block.text === "string",
		);
		if (!textBlock || !textBlock.text) {
			return { tags: [], ok: false, error: "No text block in API response" };
		}

		const parsed = JSON.parse(textBlock.text) as { tags?: unknown };
		if (!Array.isArray(parsed.tags)) {
			return { tags: [], ok: false, error: "Response contained no tags array" };
		}

		const allowed = new Set(bareTags);
		const tags = parsed.tags
			.filter((tag): tag is string => typeof tag === "string")
			.filter((tag) => allowed.has(tag))
			.map((tag) => `#${tag}`);

		return { tags, ok: true };
	} catch (error) {
		return {
			tags: [],
			ok: false,
			error: error instanceof Error ? error.message : String(error),
		};
	}
}

function truncate(text: string | undefined, limit = 200): string {
	if (!text) return "(no body)";
	return text.length > limit ? `${text.slice(0, limit)}…` : text;
}
