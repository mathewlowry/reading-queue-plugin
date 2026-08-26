# Reading Queue Processor

An Obsidian plugin. It takes the raw URLs that pile up under `## shared from apps`
in today's daily note, asks Claude which of *your* project tags apply to each one,
and rewrites them as reading-queue tasks under `## Added to readme today`.

A processed URL's original line is deleted, so the inbox section empties as it goes
and nothing is ever processed twice.

**Before:**

```markdown
## Added to readme today

## shared from apps
- https://medium.com/whither-news/words-matter-damnit-fc883733a729
```

**After:**

```markdown
## Added to readme today
- [ ] [Words Matter. Damnit.](https://medium.com/whither-news/words-matter-damnit-fc883733a729) #readme #atprotocol/myhub 📅 2026-08-18

## shared from apps
```

Every item carries `#readme`, so a single vault-wide search or Dataview query gives
you the whole queue regardless of which day's note it landed in.

---

## Files — what to share, and what not to

To install the plugin, someone needs **three files**. They are what
`npm run install-plugin` copies into the vault:

| File | Share it? | What it is |
|---|---|---|
| `main.js` | ✅ **Required** | The whole plugin, bundled into one file. No dependencies to install. |
| `manifest.json` | ✅ **Required** | Name, version, and the `isDesktopOnly: false` flag that lets it run on a phone. Obsidian won't recognise the plugin without it. |
| `README.md` | ✅ Optional | This file. Not read by Obsidian — it's for the human. |

### ⚠️ Do not share this file

| File | Why not |
|---|---|
| `data.json` | **Contains your Anthropic API key in plain text**, along with your folder paths. It is created inside the plugin folder the moment you save settings, so it will be sitting right next to `main.js` when you go to copy files out. Anyone who has it can spend money on your account. |

If you're sharing by zipping the plugin folder, **open the zip and check `data.json`
isn't in it.** If you've already sent one that included it, go to
platform.claude.com → API keys, delete that key, and create a new one — a leaked key
cannot be un-leaked any other way.

The source code (`src/`, `package.json`, `esbuild.config.mjs`, `tsconfig.json`,
`scripts/`) is only needed by someone who wants to *modify* the plugin. It contains
nothing sensitive — the key lives only in `data.json`, never in the code.

---

## Installing it

Obsidian doesn't have this in its community plugin browser, so it's a manual install:

1. In the target vault, create the folder
   `<vault>/.obsidian/plugins/reading-queue-processor/`
2. Copy `main.js` and `manifest.json` into it.
3. In Obsidian: **Settings → Community plugins**, and make sure Restricted Mode is
   **off** (it blocks all community plugins).
4. Reload Obsidian (`Ctrl+R`), then enable **Reading Queue Processor** in that same
   list.
5. Open its settings and paste in an Anthropic API key (see below).

**Across your own devices:** the plugin lives inside the vault, so it travels with
whatever syncs the vault — but **Obsidian Sync does not sync community plugins by
default**. Settings → Sync → turn on "Installed community plugins", or the plugin
will only ever exist on the machine you installed it on. Note that turning this on
also syncs `data.json`, meaning your API key is copied to every synced device.

---

## What your vault needs

The plugin makes assumptions about how the vault is laid out. All of them are
adjustable in settings, but *something* has to fill each role:

- **A daily notes folder** with notes named `YYYY-MM-DD.md`. Only *today's* note is
  ever read.
- **Two H2 headings in every daily note**, in this order, as the last two sections:

  ```markdown
  ## Added to readme today

  ## shared from apps
  ```

  `## shared from apps` **must be the last section of the note.** Share-sheet tools
  append to the end of a file, so anything below it would get links dumped into it.
  Put both headings in your daily note template so every new note has them. The
  queue section is created automatically if it's missing; the inbox section is not.
- **A project tags note** — by default `projects/project tags.md`. Any `#tag` written
  anywhere in that file becomes a tag Claude is allowed to choose from. A plain
  bullet list is fine:

  ```markdown
  * #atprotocol/identity
  * #atprotocol/myhub
  * #busdev/atproto/2026pilot
  ```

  Nested tags work. Claude can only pick from this list — it cannot invent a tag —
  and returning *no* tags is a valid answer when nothing fits.
- **An Anthropic API key** (below).

Optional but useful: the **Tasks** community plugin renders the `📅 YYYY-MM-DD` due
dates and makes the queue queryable; **Dataview** gives you a whole-vault view:

````markdown
```dataview
TASK
WHERE contains(tags, "#readme") AND !completed
SORT due ASC
```
````

---

## Getting an API key

The Anthropic API is a **separate account from claude.ai**, billed separately — a
Claude Pro or Max subscription does not include API access.

1. Go to **platform.claude.com** and sign in.
2. **Add credit first** (Billing — minimum around $5). Without it the key exists but
   every request fails, which looks exactly like a broken plugin.
3. **API keys → Create Key.** Copy it immediately; it's shown once.
4. Paste it into the plugin's settings.

**Cost:** roughly a third of a US cent per link on the default model — one page fetch
plus a short classification. Twenty links a day is a couple of dollars a year. Set a
monthly spend cap in the console anyway; it costs nothing and bounds the damage if
something ever loops.

---

## Where it runs

| Device | Trigger |
|---|---|
| Desktop (Windows, macOS, Linux) | Automatically, whenever Obsidian starts |
| Phone / tablet | Manually — command palette → **Refresh Reading Queue** |

The command is registered everywhere, so you can also run it on demand on a desktop
when links arrive while Obsidian is already open.

Mobile is manual on purpose: mobile Obsidian usually stays resident in the
background, so a genuine app relaunch — the only thing that fires the startup hook —
is unpredictable. Manual triggering also narrows the window in which two devices
could edit the same daily note before sync catches up.

### The startup run waits for Sync

Obsidian finishes loading before Obsidian Sync has finished fetching. A run that
fires the instant Obsidian is ready therefore reads whatever *this* machine had on
disk — usually without the links shared from your phone since you last opened it —
finds an empty inbox, and doesn't run again that day.

So the startup run holds back until either Sync reports itself settled or the daily
notes folder stops being written to, whichever comes first, and starts anyway after
two minutes. In practice that is a short delay before the first run of the day and
no difference at all afterwards. Manual runs never wait: you triggered it, you can
see the note, you want an answer now.

Turn it off with **Wait for Sync before the startup run** if you don't use Sync.

### It looks back a day

By default the run also sweeps yesterday's note, so a link missed for any reason —
a machine that wasn't opened, a sync that arrived late — resurfaces on the next run
rather than sitting inert forever. Items found in an earlier note get their task
written into that same note; the due date is tomorrow either way, so they surface in
the queue at the right time regardless. Set **Also check earlier days** to 0 for the
old today-only behaviour, or higher to reach further back.

---

## Settings

| Setting | Default | Notes |
|---|---|---|
| Anthropic API key | *(empty)* | Stored in `data.json` **inside the vault**, in plain text |
| Model | `claude-haiku-4-5` | Sonnet 5 / Opus 5 also selectable — better judgement, higher cost |
| Run automatically on startup | on | Desktop only; mobile is always manual |
| Wait for Sync before the startup run | on | Delays the first run of the day by up to two minutes so it sees what other devices shared |
| Also check earlier days | `1` | How many previous daily notes to sweep as well as today's; 0 = today only |
| Daily notes folder | `DWNP/daily notes` | Where the `YYYY-MM-DD.md` notes live |
| Project tags file | `projects/project tags.md` | Any `#tag` in this file becomes selectable |
| Inbox heading | `shared from apps` | Must be the **last** section of the note |
| Queue heading | `Added to readme today` | Created automatically if missing |
| Debug logging | off | Writes each run's detail to the developer console |

---

## How it handles the messy cases

- **URL shapes**: bare URLs, `[url](url)` from share sheets, and `<url>` all work.
- **Non-URL text** in the inbox — the italic description line, a quote you pasted
  above a link — is never touched, and never deleted.
- **Unreachable page**: the raw URL becomes the title and it still gets a task.
- **Tagging fails** (no API key, network down, API error): the task is created with
  `#tagme` so it surfaces for manual review rather than silently arriving bare.
- **Nothing fits**: an item that ends up with no project tag gets `#tagme`, whether
  that's because tagging failed or because nothing genuinely matched. Both need your
  eye, so both are flagged the same way.
- **Same URL twice in one day**: one task, both lines removed.
- **A task for this URL already exists**: it is skipped, not written again — checked
  once before tagging, to save the fetch and the API call, and again at the moment of
  writing, against the note's current contents. The second check is what makes it a
  guarantee rather than a hope: it sees tasks that arrived from another device while
  this run was still fetching pages.
- **Trailing punctuation** is stripped from bare URLs, since a link at the end of a
  sentence is far more common than a URL genuinely ending in `.` or `)`.
- **Edits made while it runs** are preserved — the note is re-read at write time and
  the changes re-derived, rather than overwriting whatever was there when it started.

Known trade-off: the created task *is* the only record that a URL was processed, and
the duplicate check looks at one note at a time. A URL shared again on a later day
therefore still produces a second task, in that later day's note. What can no longer
happen is the same note carrying the same link twice.

---

## Building from source

Only needed if you want to change the plugin. Requires Node.js
(`winget install OpenJS.NodeJS.LTS` on Windows, then reopen the terminal).

```sh
cd reading-queue-plugin
npm install        # once — downloads the build tools
npm run release    # type-check, bundle, and copy into the vault
```

`npm run release` is `npm run build` followed by `npm run install-plugin`. Run them
separately to see each step. `npm run dev` rebuilds on every save while you're
editing, but writes `main.js` here — you still need `npm run install-plugin` to push
it to the vault.

The vault path lives in `scripts/install.mjs`; edit it there if your vault is
somewhere else.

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
Anthropic SDK: those are Node-only and would stop the plugin working on a phone.
There are no runtime dependencies at all — `main.js` is the entire plugin.

The source folder deliberately sits **outside** the vault: `node_modules` holds
thousands of files and would bloat Obsidian's index. `scripts/install.mjs` is the
bridge between the two.

---

## Licence

MIT. Author: Mathew Lowry.
