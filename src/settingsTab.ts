import { App, PluginSettingTab, Setting } from "obsidian";
import type ReadingQueuePlugin from "./main";
import { MODEL_OPTIONS } from "./types";

export class ReadingQueueSettingTab extends PluginSettingTab {
	private plugin: ReadingQueuePlugin;

	constructor(app: App, plugin: ReadingQueuePlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName("Anthropic API key")
			.setDesc(
				"Used to work out which project tags apply. Stored in this plugin's data file inside the vault, " +
					"so it syncs to every device the vault syncs to.",
			)
			.addText((text) => {
				text.inputEl.type = "password";
				text
					.setPlaceholder("sk-ant-...")
					.setValue(this.plugin.settings.apiKey)
					.onChange(async (value) => {
						this.plugin.settings.apiKey = value.trim();
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName("Model")
			.setDesc("Which Claude model does the tagging.")
			.addDropdown((dropdown) => {
				for (const [id, label] of Object.entries(MODEL_OPTIONS)) {
					dropdown.addOption(id, label);
				}
				dropdown.setValue(this.plugin.settings.model).onChange(async (value) => {
					this.plugin.settings.model = value;
					await this.plugin.saveSettings();
				});
			});

		new Setting(containerEl)
			.setName("Run automatically on startup")
			.setDesc(
				"Desktop only. On mobile the queue is always processed manually, via the " +
					"'Refresh Reading Queue' command.",
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.runOnStartupDesktop).onChange(async (value) => {
					this.plugin.settings.runOnStartupDesktop = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl).setName("Paths").setHeading();

		new Setting(containerEl)
			.setName("Daily notes folder")
			.setDesc("Where the YYYY-MM-DD.md notes live.")
			.addText((text) =>
				text.setValue(this.plugin.settings.dailyNotesFolder).onChange(async (value) => {
					this.plugin.settings.dailyNotesFolder = value.replace(/\/+$/, "").trim();
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Project tags file")
			.setDesc("The note listing the available #tags.")
			.addText((text) =>
				text.setValue(this.plugin.settings.projectTagsPath).onChange(async (value) => {
					this.plugin.settings.projectTagsPath = value.trim();
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl).setName("Headings").setHeading();

		new Setting(containerEl)
			.setName("Inbox heading")
			.setDesc("The H2 section shared links arrive under. Must be the last section of the note.")
			.addText((text) =>
				text.setValue(this.plugin.settings.inboxHeading).onChange(async (value) => {
					this.plugin.settings.inboxHeading = value.trim();
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Queue heading")
			.setDesc("The H2 section finished tasks are written under.")
			.addText((text) =>
				text.setValue(this.plugin.settings.queueHeading).onChange(async (value) => {
					this.plugin.settings.queueHeading = value.trim();
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Debug logging")
			.setDesc("Write details of each run to the developer console.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.debug).onChange(async (value) => {
					this.plugin.settings.debug = value;
					await this.plugin.saveSettings();
				}),
			);
	}
}
