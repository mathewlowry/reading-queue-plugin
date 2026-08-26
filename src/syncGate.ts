/**
 * Holding the automatic run back until Obsidian Sync has settled.
 *
 * The bug this exists for: the startup run fired from
 * `workspace.onLayoutReady()`, which means "the local vault index is ready" and
 * says nothing about Sync having connected, let alone having delivered the
 * links shared from another device. A PC opened in the morning therefore read a
 * stale copy of today's note, found an empty inbox, reported "nothing new to
 * process", and — because the plugin only ever looks at today — never ran
 * again. Meanwhile a second machine still holding pre-delete copies of the same
 * URL lines processed them itself, and the merge left two tasks per link.
 *
 * Two independent signals are used, because neither alone is trustworthy:
 *
 * 1. **Obsidian Sync's own status.** Accurate when it's there, but it is not
 *    part of the public plugin API — it hangs off an internal plugin instance
 *    and could change shape in any Obsidian release. Every access below is
 *    defensive, and anything unrecognised counts as "unavailable" rather than
 *    being guessed at.
 * 2. **The daily-notes folder going quiet.** Depends on no internals at all:
 *    watch for writes and wait until they stop. Cruder, because silence early
 *    on means "sync hasn't started yet" just as often as "sync has finished" —
 *    which is why silence is only believed after a minimum grace period.
 *
 * Whichever signal opens the gate, it always opens by `maxWaitMs`. Running late
 * beats never running.
 */

import { App, EventRef, TAbstractFile } from "obsidian";

export type SyncState = "synced" | "syncing" | "unavailable";

export interface GateTiming {
	/** Silence is not believed before this much time has passed. */
	minWaitMs: number;
	/** How long the folder must sit unwritten to count as quiet. */
	quietMs: number;
	/** Hard cap: the gate opens regardless once this is reached. */
	maxWaitMs: number;
	/** How often to re-check. */
	pollMs: number;
}

export const DEFAULT_TIMING: GateTiming = {
	minWaitMs: 20_000,
	quietMs: 8_000,
	maxWaitMs: 120_000,
	pollMs: 500,
};

export interface GateResult {
	/** Which signal opened the gate. Worth reading in the debug log. */
	reason: "sync-settled" | "quiet" | "timeout";
	waitedMs: number;
	/** Sync's reported state when the gate opened. */
	state: SyncState;
	/** True when Sync was seen mid-sync at any point during the wait. */
	sawSyncing: boolean;
}

/**
 * Map Sync's human-readable status onto something we can act on.
 *
 * Exported so the mapping can be checked in isolation — it is guesswork about
 * another plugin's wording, and wording is exactly the sort of thing that
 * changes quietly.
 */
export function interpretSyncStatus(raw: string): SyncState {
	const text = raw.trim().toLowerCase();
	if (!text) return "unavailable";

	// "fully synced", "all synced", "up to date"
	if (text.includes("synced") || text.includes("up to date")) return "synced";

	// Paused or broken: there is nothing to wait for, so fall back to quiet.
	if (/paused|error|failed|offline|stopped|disabled/.test(text)) return "unavailable";

	// "syncing", "synchronizing", "connecting", "downloading", "uploading"…
	return "syncing";
}

/**
 * Read Obsidian Sync's status without assuming it is there or that it looks
 * the way it looked when this was written. Any surprise means "unavailable",
 * which costs us nothing worse than falling back to the quiet-period signal.
 */
export function readSyncState(app: App): SyncState {
	try {
		/* eslint-disable @typescript-eslint/no-explicit-any */
		const internal = (app as any).internalPlugins;
		const plugin = internal?.plugins?.sync ?? internal?.getPluginById?.("sync");
		if (!plugin || plugin.enabled === false) return "unavailable";

		const instance = plugin.instance;
		if (!instance) return "unavailable";

		const raw =
			(typeof instance.getStatus === "function" ? instance.getStatus() : undefined) ??
			instance.syncStatus ??
			instance.status;
		/* eslint-enable @typescript-eslint/no-explicit-any */

		return typeof raw === "string" ? interpretSyncStatus(raw) : "unavailable";
	} catch {
		return "unavailable";
	}
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/**
 * Wait until it is safe to read the daily notes.
 *
 * @param watchFolder vault-relative daily-notes folder; writes anywhere inside
 * it reset the quiet timer, which covers today's note being created by Sync as
 * well as being modified.
 */
export async function waitForSync(
	app: App,
	watchFolder: string,
	timing: GateTiming = DEFAULT_TIMING,
	shouldAbort: () => boolean = () => false,
): Promise<GateResult> {
	const started = Date.now();
	const prefix = `${watchFolder.replace(/\/+$/, "")}/`;

	let lastWrite = started;
	let sawSyncing = false;

	const touched = (file: TAbstractFile): void => {
		if (file.path.startsWith(prefix)) lastWrite = Date.now();
	};

	const refs: EventRef[] = [
		app.vault.on("modify", touched),
		app.vault.on("create", touched),
		app.vault.on("rename", touched),
	];

	try {
		for (;;) {
			const elapsed = Date.now() - started;
			const state = readSyncState(app);
			if (state === "syncing") sawSyncing = true;

			const quiet = Date.now() - lastWrite >= timing.quietMs;
			const pastGrace = elapsed >= timing.minWaitMs;

			// Sync says it is done. Still require quiet, because "done" arrives
			// a moment before the last write lands, and require either that we
			// watched it working or that the grace period has passed — a status
			// that read "synced" from the very first poll may just mean Sync had
			// not woken up yet.
			if (state === "synced" && quiet && (sawSyncing || pastGrace)) {
				return { reason: "sync-settled", waitedMs: elapsed, state, sawSyncing };
			}

			// No usable status. Silence plus the grace period is all we have.
			if (state === "unavailable" && quiet && pastGrace) {
				return { reason: "quiet", waitedMs: elapsed, state, sawSyncing };
			}

			if (elapsed >= timing.maxWaitMs || shouldAbort()) {
				return { reason: "timeout", waitedMs: elapsed, state, sawSyncing };
			}

			await sleep(timing.pollMs);
		}
	} finally {
		for (const ref of refs) app.vault.offref(ref);
	}
}
