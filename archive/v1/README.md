# Reading Queue Processor — v1 archived build

Archived 2026-08-31, before v2 work started.

`main.js` and `manifest.json` here are the exact files that were running in the
`Claude code` vault at that date. This is the fallback if v2 turns out worse.

## What v1 is

Everything up to and including the sync-timing fix — git tag `v1`, commit `7fd5fda`.
Includes: `#tagme` on zero tags, tag descriptions and examples sent to the model,
confidence scoring, most-specific-tag-only, the Obsidian Sync gate and the duplicate
guard.

**Caveat:** the sync-timing fix was built and installed on 2026-08-26 but never
confirmed working end-to-end. v1 is the last *installed* version, not a proven-good one.

## To revert to v1

1. Copy `main.js` and `manifest.json` from this folder over the two files in
   `Claude code/.obsidian/plugins/reading-queue-processor/`.
2. **Restart Obsidian** on each machine. Plugins load `main.js` at startup only —
   without a restart the old code stays in memory and nothing appears to change.
3. Community-plugin sync carries the restored `main.js` to the other PC and the
   phone by itself. Each of those also needs a restart.

Do **not** copy `data.json` into or out of this folder — it holds the Anthropic API
key in plain text.

## To revert the source

`git checkout main` (v1 lives on `main`; v2 work is on the `v2` branch), or
`git checkout v1` for the tagged commit directly.
