/**
 * Copies the built plugin into the "Claude code" vault.
 *
 * Run with: npm run install-plugin
 * (or `npm run release`, which builds and then installs in one go)
 *
 * The source tree deliberately lives outside the vault — `node_modules` holds
 * thousands of files and would bloat Obsidian's index — so this script is the
 * bridge between the two.
 */

import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(here, "..");

const VAULT = resolve(projectRoot, "..", "Claude code");
const TARGET = join(VAULT, ".obsidian", "plugins", "reading-queue-processor");

const FILES = ["main.js", "manifest.json"];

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
