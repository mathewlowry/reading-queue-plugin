/**
 * Asking Claude which of the user's project tags apply to a resource.
 *
 * Calls the Messages API over raw HTTP through Obsidian's `requestUrl`, rather
 * than the Anthropic SDK, which is Node-only and would break the plugin on
 * mobile. The reply is constrained by a JSON schema whose `enum` is the user's
 * own tag list, so the model cannot invent a tag that doesn't exist.
 *
 * The tag list is not just names: each tag carries the description and worked
 * examples written beside it in the project tags note. A bare slug like
 * `atprotocol/atscience` leaves the model guessing what the tag covers; the
 * description and the yes/no examples are what turn the guess into a judgement.
 */

import { App, TFile, requestUrl } from "obsidian";
import { Confidence, ProjectTag, ReadingQueueSettings, TagResult } from "./types";

const API_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";
const MAX_TOKENS = 1024;

const CONFIDENCE_VALUES: Confidence[] = ["high", "medium", "low"];

const SYSTEM_PROMPT =
	"You tag reading-queue resources against a fixed list of the user's project tags. " +
	"Each tag comes with a description of what it covers and, usually, examples of " +
	"resources that do or do not belong under it. Judge against those, not against the " +
	"tag name alone. " +
	"Return only tags that are relevant to the resource. " +
	"An empty list is a correct and expected answer when nothing fits — never stretch " +
	"for a match. " +
	"The tags are hierarchical, separated by slashes. Return only the most specific tag " +
	"that fits: if a resource belongs under atprotocol/identity/age, return that alone " +
	"and not atprotocol/identity or atprotocol as well. Return a parent tag only when the " +
	"resource fits the parent but none of its children. " +
	"Report your confidence in the tags you chose: 'high' when the resource clearly " +
	"belongs under them, 'medium' when it fits but sits at the edge of the description, " +
	"'low' when the match is borderline and a human should check it. Judge confidence on " +
	"the tags you returned — if you return no tags, judge how sure you are that nothing fits.";

/**
 * Read the project tag list.
 *
 * The format is one top-level bullet per tag — `* #tag - what it covers` — with
 * optional indented `yes:` / `no:` example lines beneath it. Indented lines that
 * are neither become extra description, so a long definition can wrap.
 *
 * A tag is only recognised on an unindented line, which keeps a `#` inside an
 * example URL (`https://example.com/#/settings`) from being read as a tag.
 */
export async function loadProjectTags(app: App, path: string): Promise<ProjectTag[]> {
	const file = app.vault.getAbstractFileByPath(path);
	if (!(file instanceof TFile)) return [];

	const raw = await app.vault.cachedRead(file);

	const seen = new Set<string>();
	const tags: ProjectTag[] = [];
	let current: ProjectTag | null = null;

	for (const line of raw.split("\n")) {
		if (!line.trim()) continue;

		if (/^\s/.test(line)) {
			if (!current) continue;

			const example = /^\s*[*\-+]?\s*(yes|no)\s*[:\-]\s*(.+)$/i.exec(line);
			if (example) {
				const [, verdict, value] = example;
				const target =
					verdict.toLowerCase() === "yes"
						? current.positiveExamples
						: current.negativeExamples;
				target.push(value.trim());
			} else {
				// Wrapped description text.
				const text = line.replace(/^\s*[*\-+]?\s*/, "").trim();
				current.description = current.description ? `${current.description} ${text}` : text;
			}
			continue;
		}

		const match = /#[A-Za-z0-9_\-/]+/.exec(line);
		if (!match) continue;
		if (seen.has(match[0])) {
			// Duplicate tag line: ignore it, and make sure any example lines
			// beneath it don't attach to whatever tag came before.
			current = null;
			continue;
		}
		seen.add(match[0]);

		// Everything after the tag is its description, minus a separator.
		const description = line
			.slice(match.index + match[0].length)
			.replace(/^\s*[—–:-]+\s*/, "")
			.trim();

		current = { tag: match[0], description, positiveExamples: [], negativeExamples: [] };
		tags.push(current);
	}

	return tags;
}

/**
 * Ask Claude for the relevant tags. Never throws: any failure comes back as
 * `ok: false`, which the caller turns into a #tagme task.
 */
export async function suggestTags(
	settings: ReadingQueueSettings,
	projectTags: ProjectTag[],
	page: { url: string; title: string; description: string; content: string; shell: boolean },
): Promise<TagResult> {
	if (!settings.apiKey) {
		return failure("No API key configured");
	}
	if (projectTags.length === 0) {
		return failure("No project tags found");
	}

	// The schema enum uses bare names; the leading # goes back on afterwards.
	const bareTags = projectTags.map((entry) => entry.tag.replace(/^#/, ""));

	const body = {
		model: settings.model,
		max_tokens: MAX_TOKENS,
		system: SYSTEM_PROMPT,
		messages: [
			{
				role: "user",
				content:
					`Available project tags:\n\n${describeTags(projectTags)}\n\n` +
					`Resource:\n${describeResource(page)}\n\n` +
					`Which of the available project tags is this resource relevant to?`,
			},
		],
		output_config: {
			format: {
				type: "json_schema",
				schema: {
					type: "object",
					properties: {
						reasoning: {
							type: "string",
							description: "One sentence: why these tags fit, or why none of them do.",
						},
						tags: {
							type: "array",
							items: { type: "string", enum: bareTags },
						},
						confidence: {
							type: "string",
							enum: CONFIDENCE_VALUES,
						},
					},
					required: ["reasoning", "tags", "confidence"],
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
			return failure(`API returned ${response.status}: ${truncate(response.text)}`);
		}

		const json = response.json as {
			content?: Array<{ type: string; text?: string }>;
			stop_reason?: string;
		};

		if (json.stop_reason === "refusal") {
			return failure("Model declined to answer");
		}

		const textBlock = (json.content ?? []).find(
			(block) => block.type === "text" && typeof block.text === "string",
		);
		if (!textBlock || !textBlock.text) {
			return failure("No text block in API response");
		}

		const parsed = JSON.parse(textBlock.text) as {
			tags?: unknown;
			reasoning?: unknown;
			confidence?: unknown;
		};
		if (!Array.isArray(parsed.tags)) {
			return failure("Response contained no tags array");
		}

		const allowed = new Set(bareTags);
		const tags = dropAncestorTags(
			parsed.tags
				.filter((tag): tag is string => typeof tag === "string")
				.filter((tag) => allowed.has(tag)),
		).map((tag) => `#${tag}`);

		return {
			tags,
			reasoning: typeof parsed.reasoning === "string" ? parsed.reasoning : "",
			confidence: toConfidence(parsed.confidence),
			ok: true,
		};
	} catch (error) {
		return failure(error instanceof Error ? error.message : String(error));
	}
}

/**
 * Keep only the most specific tag on each branch of the hierarchy: drop any tag
 * that is a proper ancestor of another tag in the same list.
 *
 * `atprotocol/identity/age` implies `atprotocol/identity` and `atprotocol` —
 * Obsidian already surfaces the child under a search for either parent, so
 * returning the pair adds noise and no reach. The system prompt asks for this
 * too, but enforcing it here makes it a guarantee rather than a hope.
 *
 * Comparison is on the slash boundary, so `atprotocol/identity` is an ancestor
 * of `atprotocol/identity/age` but not of an unrelated `atprotocol/identityx`.
 * Order is preserved.
 */
export function dropAncestorTags(tags: string[]): string[] {
	return tags.filter(
		(candidate) => !tags.some((other) => other !== candidate && other.startsWith(`${candidate}/`)),
	);
}

/**
 * Render the tag list for the prompt: name, description, and examples. This is
 * the payload that turns a slug into something the model can reason about.
 */
function describeTags(projectTags: ProjectTag[]): string {
	return projectTags
		.map((entry) => {
			const name = entry.tag.replace(/^#/, "");
			const lines = [entry.description ? `- ${name}: ${entry.description}` : `- ${name}`];

			if (entry.positiveExamples.length > 0) {
				lines.push(`    Fits: ${entry.positiveExamples.join(" | ")}`);
			}
			if (entry.negativeExamples.length > 0) {
				lines.push(`    Does not fit: ${entry.negativeExamples.join(" | ")}`);
			}
			return lines.join("\n");
		})
		.join("\n");
}

/**
 * Render the resource. When the fetch came back as an empty shell, say so
 * plainly — the model should know it is judging from the URL and title rather
 * than concluding the page was genuinely about nothing.
 */
function describeResource(page: {
	url: string;
	title: string;
	description: string;
	content: string;
	shell: boolean;
}): string {
	const lines = [`- URL: ${page.url}`, `- Title: ${page.title}`];

	if (page.description) {
		lines.push(`- Page summary: ${page.description}`);
	}

	if (page.shell) {
		lines.push(
			"- Content excerpt: (none — this page is a JavaScript application whose text " +
				"could not be extracted. Judge from the URL, title, and any page summary above.)",
		);
	} else if (page.content) {
		lines.push(`- Content excerpt: ${page.content}`);
	} else {
		lines.push("- Content excerpt: (the page could not be fetched)");
	}

	return lines.join("\n");
}

function toConfidence(value: unknown): Confidence {
	return CONFIDENCE_VALUES.includes(value as Confidence) ? (value as Confidence) : "low";
}

/** A failed call yields no tags, which the caller turns into #tagme. */
function failure(error: string): TagResult {
	return { tags: [], reasoning: "", confidence: "low", ok: false, error };
}

function truncate(text: string | undefined, limit = 200): string {
	if (!text) return "(no body)";
	return text.length > limit ? `${text.slice(0, limit)}…` : text;
}
