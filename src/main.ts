import { Notice, Platform, Plugin } from "obsidian";
import {
	MigrationSummary,
	createNotesForV1Items,
	previewV1Items,
	retagTagmeNotes,
	rewriteV1TaskLines,
} from "./migration";
import { processDailyNotes } from "./processor";
import { ReadingQueueSettingTab } from "./settingsTab";
import { DEFAULT_TIMING, waitForSync } from "./syncGate";
import { DEFAULT_SETTINGS, ReadingQueueSettings } from "./types";

export default class ReadingQueuePlugin extends Plugin {
	settings: ReadingQueueSettings = DEFAULT_SETTINGS;
	private running = false;
	private unloading = false;

	async onload(): Promise<void> {
		await this.loadSettings();
		this.addSettingTab(new ReadingQueueSettingTab(this.app, this));

		// Registered on every platform: it is the only trigger on mobile, and
		// on desktop it handles links that arrive while Obsidian is open.
		this.addCommand({
			id: "refresh-reading-queue",
			name: "Refresh Reading Queue",
			callback: () => {
				void this.run(true);
			},
		});

		// The one-off conversion of the pre-v2 back catalogue. Four commands
		// rather than one, deliberately: preview touches nothing, creating notes
		// only adds files, rewriting edits nineteen historical daily notes, and
		// re-tagging spends money. Run and inspected separately, a bad step costs
		// one step instead of the lot.
		this.addCommand({
			id: "migrate-v1-preview",
			name: "Migrate v1 items: 0. preview (changes nothing)",
			callback: () => {
				void this.migrate("previewing", () => previewV1Items(this.app, this.settings));
			},
		});

		this.addCommand({
			id: "migrate-v1-create-notes",
			name: "Migrate v1 items: 1. create resource notes",
			callback: () => {
				void this.migrate("creating notes", (progress) =>
					createNotesForV1Items(this.app, this.settings, progress),
				);
			},
		});

		this.addCommand({
			id: "migrate-v1-rewrite-tasks",
			name: "Migrate v1 items: 2. rewrite task lines",
			callback: () => {
				void this.migrate("rewriting task lines", () =>
					rewriteV1TaskLines(this.app, this.settings),
				);
			},
		});

		this.addCommand({
			id: "migrate-v1-retag",
			name: "Migrate v1 items: 3. re-tag #tagme notes",
			callback: () => {
				void this.migrate("re-tagging", (progress) =>
					retagTagmeNotes(this.app, this.settings, progress),
				);
			},
		});

		if (!Platform.isMobile && this.settings.runOnStartupDesktop) {
			this.app.workspace.onLayoutReady(() => {
				void this.startupRun();
			});
		}
	}

	/**
	 * Run one migration step, with a notice that counts up.
	 *
	 * Shares the `running` flag with the ordinary queue run: a migration and a
	 * refresh both rewrite daily notes, and two of those at once is the
	 * duplicate bug all over again.
	 */
	private async migrate(
		label: string,
		work: (
			onProgress: (done: number, total: number) => void,
		) => Promise<MigrationSummary>,
	): Promise<void> {
		if (this.running) {
			new Notice("Reading queue: already running");
			return;
		}

		this.running = true;
		// Duration 0 keeps the notice up: this takes minutes, not seconds, and a
		// progress count that vanishes after five seconds is worse than none.
		const notice = new Notice(`Reading queue: ${label}…`, 0);

		try {
			const summary = await work((done, total) => {
				notice.setMessage(`Reading queue: ${label} — ${done} of ${total}`);
			});
			notice.hide();
			new Notice(summary.message, 15000);
		} catch (error) {
			notice.hide();
			console.error(`[reading-queue] migration (${label}) failed`, error);
			new Notice(`Reading queue: ${label} failed — see the developer console`);
		} finally {
			this.running = false;
		}
	}

	onunload(): void {
		// The startup run may still be sitting in the sync gate. Tell it to stop
		// waiting rather than waking up inside a plugin that no longer exists.
		this.unloading = true;
	}

	/**
	 * The automatic run. `onLayoutReady` only promises that the *local* vault is
	 * indexed, so firing straight away means reading whatever this machine
	 * happened to have on disk — typically without the links shared from the
	 * phone. Wait for Sync to settle first; a run a minute late is worth far
	 * more than a run that sees nothing.
	 *
	 * A manual run never waits: if you triggered it yourself, you can see the
	 * state of the note and you want an answer now.
	 */
	private async startupRun(): Promise<void> {
		if (this.settings.waitForSyncOnStartup) {
			const gate = await waitForSync(
				this.app,
				this.settings.dailyNotesFolder,
				DEFAULT_TIMING,
				() => this.unloading,
			);
			if (this.settings.debug) {
				console.log("[reading-queue] startup gate opened", gate);
			}
			if (this.unloading) return;
		}

		await this.run(false);
	}

	/**
	 * @param manual true when the user asked for it — manual runs always report
	 * back, automatic ones stay quiet unless they actually did something.
	 */
	async run(manual: boolean): Promise<void> {
		if (this.running) {
			if (manual) new Notice("Reading queue: already running");
			return;
		}

		this.running = true;
		try {
			const summary = await processDailyNotes(this.app, this.settings);
			if (manual || !summary.idle) new Notice(summary.message);
		} catch (error) {
			console.error("[reading-queue] run failed", error);
			new Notice("Reading queue: failed — see the developer console for details");
		} finally {
			this.running = false;
		}
	}

	async loadSettings(): Promise<void> {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}
}
