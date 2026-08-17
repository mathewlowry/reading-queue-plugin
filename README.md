# Reading Queue Processor

An Obsidian plugin. It takes the raw URLs that pile up under `## shared from apps`
in today's daily note, works out which of your project tags apply to each one, and
rewrites them as reading-queue tasks under `## Added to readme today`.

A processed URL's original line is deleted, so the inbox section empties as it goes
and nothing is ever processed twice.

```
## Added to readme today
- [ ] [Words matter, damnit](https://medium.com/...) #readme #atprotocol/myhub 📅 2026-08-18

## shared from apps
(empty — ready for the next share)
```

## Where it runs

| Device | Trigger |
|---|---|
| Both PCs | Automatically, whenever Obsidian starts |
| Phone | Manually — command palette → **Refresh Reading Queue** |

Only *today's* note is ever scanned. A link shared on a day the plugin never runs
stays where it is until you deal with it by hand.

## Building it

Needs Node.js installed (`winget install OpenJS.NodeJS.LTS`, then reopen the terminal).

```sh
cd "C:\Users\Mathew\obsidian\AI-playground\reading-queue-plugin"
npm install        # once, downloads the build tools
npm run release    # type-check, bundle, and copy into the vault
```

`npm run release` is `npm run build` followed by `npm run install-plugin`. Run them
separately if you want to see each step.

While actively editing the code, `npm run dev` rebuilds on every save — but it writes
`main.js` here, so you still need `npm run install-plugin` to push it to the vault.

## Installing it

`npm run release` copies two files — `main.js` and `manifest.json` — into
`Claude code/.obsidian/plugins/reading-queue-processor/`.

Then, in Obsidian:

1. Reload (Ctrl+R) so it notices the new plugin.
2. Settings → Community plugins → enable **Reading Queue Processor**.
3. Open its settings and paste in an Anthropic API key.

**For the phone and the second PC:** the plugin travels with the vault, but Obsidian
Sync does *not* sync community plugins by default — turn that on in the Sync settings,
or the plugin will only ever exist on this machine.

## Settings

| Setting | Default | Notes |
|---|---|---|
| Anthropic API key | *(empty)* | Stored in `data.json` **inside the vault**, in plain text, so it syncs everywhere the vault does |
| Model | `claude-haiku-4-5` | Sonnet 5 / Opus 5 also selectable — better judgement, higher cost |
| Run automatically on startup | on | Desktop only; mobile is always manual |
| Daily notes folder | `DWNP/daily notes` | |
| Project tags file | `projects/project tags.md` | Any `#tag` found in this file becomes selectable |
| Inbox heading | `shared from apps` | Must be the **last** section of the note |
| Queue heading | `Added to readme today` | Created automatically if missing |
| Debug logging | off | Writes each run's detail to the developer console |

## How it handles the messy cases

- **URL shapes**: bare URLs, `[url](url)` from share sheets, and `<url>` all work.
- **Non-URL text** in the inbox — the italic description line, a quote you pasted
  above a link — is never touched, and never deleted.
- **Unreachable page**: the raw URL becomes the title and it still gets a task.
- **Tagging fails** (no API key, network down, API error): the task is created with
  `#tagme` so it surfaces for manual review rather than silently arriving bare.
- **Same URL twice in one day**: one task, both lines removed.
- **Trailing punctuation** is stripped from bare URLs, since a link at the end of a
  sentence is far more common than a URL genuinely ending in `.` or `)`.
- **Edits made while it runs** are preserved — the note is re-read at write time and
  the changes re-derived, rather than overwriting whatever was there when it started.

## Layout

```
src/
  main.ts         plugin entry point, triggers, notices
  processor.ts    the pipeline, and the note-rewriting logic
  scanner.ts      finding URLs in the inbox section
  sections.ts     locating and editing the two H2 sections
  fetcher.ts      fetching a page's title and text
  tagger.ts       the Claude API call
  taskCreator.ts  building the task line
  settingsTab.ts  the settings pane
  types.ts        settings and shared shapes
```

Everything goes through Obsidian's `requestUrl` rather than `node-fetch` or the
Anthropic SDK: those are Node-only and would stop the plugin working on the phone.
There are no runtime dependencies at all.
