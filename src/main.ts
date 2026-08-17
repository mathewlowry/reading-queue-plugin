import { Notice, Platform, Plugin } from "obsidian";
import { processTodaysNote } from "./processor";
import { ReadingQueueSettingTab } from "./settingsTab";
import { DEFAULT_SETTINGS, ReadingQueueSettings } from "./types";

export default class ReadingQueuePlugin extends Plugin {
	settings: ReadingQueueSettings = DEFAULT_SETTINGS;
	private running = false;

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
				void this.run(false);
			});
		}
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
			const summary = await processTodaysNote(this.app, this.settings);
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
