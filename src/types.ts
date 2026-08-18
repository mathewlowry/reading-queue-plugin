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

/** Result of trying to fetch a shared URL. */
export interface FetchedPage {
	title: string;
	content: string;
	ok: boolean;
}

/** Result of asking Claude which project tags apply. */
export interface TagResult {
	tags: string[];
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
}
