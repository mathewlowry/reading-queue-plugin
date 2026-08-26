export interface ReadingQueueSettings {
	/** Anthropic API key. Stored in the plugin's data.json inside the vault. */
	apiKey: string;
	/** Claude model id used for tagging. */
	model: string;
	/** Vault-relative folder holding the daily notes. */
	dailyNotesFolder: string;
	/** Vault-relative path to the list of project tags. */
	projectTagsPath: string;
	/** H2 heading the finished tasks are written under. */
	queueHeading: string;
	/** H2 heading the raw shared URLs arrive under. */
	inboxHeading: string;
	/** Run automatically when Obsidian starts (desktop only). */
	runOnStartupDesktop: boolean;
	/**
	 * Hold the automatic startup run back until Obsidian Sync has settled.
	 * Without this the run reads whatever the local copy of the note happened
	 * to say at launch, which is often not what another device shared.
	 */
	waitForSyncOnStartup: boolean;
	/**
	 * How many earlier daily notes to sweep as well as today's. 0 = today
	 * only. Insurance: a link the plugin missed resurfaces the next day
	 * instead of being lost.
	 */
	catchUpDays: number;
	/** Log detail to the developer console. */
	debug: boolean;
}

export const DEFAULT_SETTINGS: ReadingQueueSettings = {
	apiKey: "",
	model: "claude-haiku-4-5",
	dailyNotesFolder: "DWNP/daily notes",
	projectTagsPath: "projects/project tags.md",
	queueHeading: "Added to readme today",
	inboxHeading: "shared from apps",
	runOnStartupDesktop: true,
	waitForSyncOnStartup: true,
	catchUpDays: 1,
	debug: false,
};

/** Selectable models, cheapest first. */
export const MODEL_OPTIONS: Record<string, string> = {
	"claude-haiku-4-5": "Haiku 4.5 — cheapest, fine for tagging",
	"claude-sonnet-5": "Sonnet 5 — better judgement, costs more",
	"claude-opus-5": "Opus 5 — best judgement, most expensive",
};

/** A URL found in the inbox section, with the line it sits on. */
export interface SharedLink {
	url: string;
	lineIndex: number;
}

/**
 * One entry from the project tag list: the tag itself, what it covers, and
 * worked examples of resources that do and don't belong under it.
 */
export interface ProjectTag {
	/** With the leading #, e.g. "#atprotocol/atscience". */
	tag: string;
	/** Prose describing what the tag covers. Empty when the line is bare. */
	description: string;
	/** Resources that belong under this tag. */
	positiveExamples: string[];
	/** Resources that look close but don't belong. */
	negativeExamples: string[];
}

/** Result of trying to fetch a shared URL. */
export interface FetchedPage {
	title: string;
	/** og:description or <meta name="description">, empty when absent. */
	description: string;
	/** Body text excerpt, empty when nothing usable could be extracted. */
	content: string;
	/**
	 * True when the page loaded but yielded almost no text — a client-rendered
	 * app whose content arrives via JavaScript we don't run. The tagger is told
	 * this explicitly, rather than being handed near-empty content and left to
	 * conclude the page was about nothing.
	 */
	shell: boolean;
	ok: boolean;
}

/** How sure the model is that the tags it chose actually fit. */
export type Confidence = "high" | "medium" | "low";

/** Result of asking Claude which project tags apply. */
export interface TagResult {
	tags: string[];
	/** One sentence explaining the choice. Logged in debug mode only. */
	reasoning: string;
	confidence: Confidence;
	ok: boolean;
	error?: string;
}

/** A link that has been fetched and tagged, ready to become a task. */
export interface ProcessedItem {
	url: string;
	title: string;
	tags: string[];
	/** False when tagging failed. Zero tags — for either reason — means #tagme. */
	tagged: boolean;
	/** Drives the #low marker on borderline tags. */
	confidence: Confidence;
}
