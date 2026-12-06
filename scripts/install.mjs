/**
 * Copies the built plugin into the Obsidian vault next door.
 *
 * Run with: npm run install-plugin
 * (or `npm run release`, which builds and then installs in one go)
 *
 * The source tree deliberately lives outside the vault — `node_modules` holds
 * thousands of files and would bloat Obsidian's index — so this script is the
 * bridge between the two.
 *
 * The vault is *found* rather than named. It used to be hardcoded as
 * "Claude code", which is the folder name on the laptop and not on the desktop,
 * where the same vault is called "claude" — Obsidian Sync syncs a vault's
 * contents, not its folder name, so the two machines are free to disagree and
 * do. Anything that hardcodes one of those names works on exactly one machine
 * and breaks silently the day a folder is renamed. A sibling folder containing
 * a `.obsidian` directory is what a vault actually *is*, so that is what this
 * looks for.
 */

import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(here, "..");
const parent = resolve(projectRoot, "..");

/** Every sibling folder that is an Obsidian vault. */
function findVaults() {
	return readdirSync(parent, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => join(parent, entry.name))
		.filter((path) => existsSync(join(path, ".obsidian")));
}

/** An explicit VAULT_PATH always wins — including when detection is ambiguous. */
function chooseVault() {
	if (process.env.VAULT_PATH) return resolve(process.env.VAULT_PATH);

	const vaults = findVaults();

	if (vaults.length === 0) {
		console.error(`No Obsidian vault found beside the source tree, in: ${parent}`);
		console.error("A vault is a folder containing a .obsidian directory.");
		console.error('Set VAULT_PATH to point at it: VAULT_PATH="..." npm run install-plugin');
		process.exit(1);
	}

	if (vaults.length > 1) {
		console.error(`More than one vault found beside the source tree, in: ${parent}`);
		for (const path of vaults) console.error(`  ${path}`);
		console.error('Pick one: VAULT_PATH="..." npm run install-plugin');
		process.exit(1);
	}

	return vaults[0];
}

const VAULT = chooseVault();
const TARGET = join(VAULT, ".obsidian", "plugins", "reading-queue-processor");

// main.js + manifest.json are what Obsidian needs; README.md rides along so the
// installed folder is also the folder you can share with someone else.
// NOTE: data.json (created here when you save settings) holds the API key —
// it is deliberately never copied, and must never be shared.
const FILES = ["main.js", "manifest.json", "README.md", "THIRD-PARTY-NOTICES.txt"];

if (!existsSync(VAULT)) {
	console.error(`Vault not found at: ${VAULT}`);
	console.error("Edit the VAULT path in scripts/install.mjs if the vault has moved.");
	process.exit(1);
}

const missing = FILES.filter((file) => !existsSync(join(projectRoot, file)));
if (missing.length > 0) {
	console.error(`Missing build output: ${missing.join(", ")}`);
	console.error("Run `npm run build` first.");
	process.exit(1);
}

mkdirSync(TARGET, { recursive: true });

for (const file of FILES) {
	copyFileSync(join(projectRoot, file), join(TARGET, file));
	console.log(`copied ${file}`);
}

console.log(`\nInstalled to: ${TARGET}`);
console.log("Now reload Obsidian, then enable 'Reading Queue Processor' under");
console.log("Settings -> Community plugins, and paste your API key into its settings.");
