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

		// The version this device is actually running, taken from the loaded
		// manifest rather than any file on disk. Plugin code arrives by sync as
		// well as by install, and Obsidian shows no build date anywhere on
		// mobile, so the plugin has to be able to answer "which build is this?"
		// itself.
		containerEl.createEl("p", {
			text: `Reading Queue Processor v${this.plugin.manifest.version} · built ${__BUILD_STAMP__}`,
			cls: "setting-item-description",
		});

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

		new Setting(containerEl)
			.setName("Wait for Sync before the startup run")
			.setDesc(
				"Obsidian starts before Sync has finished fetching. Without this, the startup run reads " +
					"whatever this machine had on disk and misses links shared from your phone or other PC. " +
					"Adds up to two minutes' delay before the first run of the day; nothing else changes.",
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.waitForSyncOnStartup).onChange(async (value) => {
					this.plugin.settings.waitForSyncOnStartup = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Also check earlier days")
			.setDesc(
				"How many previous daily notes to sweep as well as today's. 0 = today only. " +
					"Insurance: a link that was missed reappears on a later run instead of being lost.",
			)
			.addText((text) =>
				text
					.setPlaceholder("1")
					.setValue(String(this.plugin.settings.catchUpDays))
					.onChange(async (value) => {
						const days = Number.parseInt(value, 10);
						this.plugin.settings.catchUpDays = Number.isFinite(days) && days > 0 ? days : 0;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl).setName("Resource notes").setHeading();

		new Setting(containerEl)
			.setName("Create a note per resource")
			.setDesc(
				"Clip each page into its own note and point the task at that note instead of straight " +
					"at the web. Switch off to go back to plain link-only tasks; notes already written " +
					"are left alone.",
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.createNotes).onChange(async (value) => {
					this.plugin.settings.createNotes = value;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Resource notes folder")
			.setDesc(
				"Where those notes are written. This folder is also how the plugin knows which links " +
					"it has already handled, so moving notes out of it means they can be processed again.",
			)
			.addText((text) =>
				text.setValue(this.plugin.settings.notesFolder).onChange(async (value) => {
					this.plugin.settings.notesFolder = value.replace(/\/+$/, "").trim();
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Resource note template")
			.setDesc(
				"Plain markdown with {{title}}, {{url}}, {{tags}}, {{author}}, {{published}}, {{site}}, " +
					"{{description}}, {{date}} and {{content}} placeholders. Not a Templater template. " +
					"Leave blank, or point it at nothing, to use the built-in default.",
			)
			.addText((text) =>
				text.setValue(this.plugin.settings.noteTemplatePath).onChange(async (value) => {
					this.plugin.settings.noteTemplatePath = value.trim();
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl).setName("Bluesky threads").setHeading();

		new Setting(containerEl)
			.setName("Bluesky hosts")
			.setDesc(
				"Websites whose post links are Bluesky posts, one per line. Their notes get the post " +
					"and its replies, read from the AppView below, instead of the page's one-line " +
					"summary. Pages that declare their own Bluesky post address get the same treatment " +
					"from any host.",
			)
			.addTextArea((text) =>
				text.setValue(this.plugin.settings.blueskyHosts.join("\n")).onChange(async (value) => {
					this.plugin.settings.blueskyHosts = value
						.split(/[\n,]/)
						.map((host) => host.trim())
						.filter(Boolean);
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("AppView")
			.setDesc("The public Bluesky API address the threads are read from.")
			.addText((text) =>
				text.setValue(this.plugin.settings.blueskyAppView).onChange(async (value) => {
					this.plugin.settings.blueskyAppView = value.trim().replace(/\/+$/, "");
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Reply depth")
			.setDesc("How many levels of replies to clip below a post. 0 clips the post alone.")
			.addText((text) =>
				text.setValue(String(this.plugin.settings.blueskyThreadDepth)).onChange(async (value) => {
					const depth = Number.parseInt(value, 10);
					this.plugin.settings.blueskyThreadDepth = Number.isFinite(depth) && depth > 0 ? depth : 0;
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
