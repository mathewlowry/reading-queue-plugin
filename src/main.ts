import { Notice, Platform, Plugin } from "obsidian";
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

		if (!Platform.isMobile && this.settings.runOnStartupDesktop) {
			this.app.workspace.onLayoutReady(() => {
				void this.startupRun();
			});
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
