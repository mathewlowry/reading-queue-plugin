# Reading Queue Processor

> *Personal tooling, shared as is. Built for my own Obsidian content pipeline; it may not fit yours without changes. Issues and suggestions welcome, but no promises of support or fixes.* [Read more](https://experiments.myhub.ai/myhub_on_the_atmosphere)

An Obsidian plugin. It takes the raw URLs that pile up under `## shared from apps`
in today's daily note, clips each page into a note of its own, asks Claude which of
*your* project tags apply, and writes a reading-queue task under
`## Added to readme today` pointing at that note.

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
- [ ] [[reading queue/2026-08-18 Words Matter. Damnit.|Words Matter. Damnit.]] ([source](https://medium.com/whither-news/words-matter-damnit-fc883733a729)) #readme #atprotocol/myhub 📅 2026-08-18

## shared from apps
```

…plus a new note, `reading queue/2026-08-18 Words Matter. Damnit..md`, holding the
article as markdown under frontmatter recording its title, URL, tags and author.

Reading something therefore starts in the vault, with the text already there, rather
than in a browser tab — and an assistant pointed at that folder can work through the
queue without fetching anything. The original URL stays on the task line as a second,
smaller link: for citing the source, and for when the clip comes out thin.

Every item carries `#readme`, so a single vault-wide search or Dataview query gives
you the whole queue regardless of which day's note it landed in.

### How the clipping works, and where it doesn't

Extraction uses [Defuddle](https://github.com/kepano/defuddle), the library behind
Obsidian's own Web Clipper. The Clipper itself is a browser extension and cannot be
driven from inside Obsidian; its engine can, and that is what this uses.

One real limit follows from that. The Clipper works on a page the browser has already
rendered; this plugin fetches the HTML as the server sends it, before any JavaScript
runs. For an article that is the same document. For a client-rendered app — a Bluesky
post, say — there is nothing in the HTML to clip.

What happens then depends on whether the page said anything about itself. A social
post usually does: its meta description *is* the post, in full. Those notes get that
text and a short note saying it is the whole thing, because printing a warning that
nothing could be clipped directly underneath the clipped text is simply wrong. A page
that yields neither body nor description gets the warning it deserves. The task is
created either way, and either note is a perfectly good hub item — the frontmatter is
complete and the original link is there.

**Bluesky posts are the exception (since 0.6.0).** A Bluesky post's HTML holds the post at most, never its replies — on `bsky.app` just the post text, on other AT Protocol front ends such as `mu.social` not even that. But the thread is public, and Bluesky's AppView serves it as data. So for a post link on one of the hosts listed in settings, or any page that declares its own Bluesky post address (an `at:canonical` tag), the note gets the post, the posts it replies to, and its replies as nested quotes, with full links restored where Bluesky shortened them. If the AppView can't be reached, the note falls back to the behaviour above.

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
- **A folder for the resource notes** — `reading queue` by default. Created for you
  on the first run. Treat it as the plugin's record of what it has processed: a note
  moved out of it can be clipped and queued all over again.
- **A note template** — `templates/reading queue item.md` by default. Plain markdown
  with `{{title}}`, `{{url}}`, `{{tags}}`, `{{author}}`, `{{published}}`, `{{site}}`,
  `{{description}}`, `{{date}}` and `{{content}}` substituted in. This is **not** a
  Templater template: Templater only runs when Obsidian inserts a template, and a
  plugin writing a file directly never goes through it. If the file is missing, a
  built-in default is used instead, so a typo in the path costs formatting, not the
  clip.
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
| Create a note per resource | on | Off returns to plain link-only tasks; notes already written are left alone |
| Resource notes folder | `reading queue` | Also how the plugin knows which links it has already handled |
| Resource note template | `templates/reading queue item.md` | Plain markdown with `{{placeholders}}` — **not** a Templater template. Missing falls back to a built-in default |
| Bluesky hosts | `bsky.app`, `mu.social` | One per line. Post links on these get the whole reply thread. Empty the list to switch it off |
| AppView | `https://public.api.bsky.app` | Where those threads are read from |
| Reply depth | `6` | Levels of replies clipped below a post; 0 = the post alone |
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
- **The lead image** is recorded as `coverImage` when the page declares one
  (`og:image`, then `twitter:image`), resolved to an absolute URL. It is the
  address, not a downloaded copy — the picture belongs to whoever published it,
  the same as the text.
- **A link with no title**: a bare URL pasted straight into a note has no label to
  use, so the title comes from the page. If the page will not give one either, the
  note is named after the host.
- **A title that is not a title**: a LinkedIn post reports its entire text as its
  title — several lines of it, truncated with an ellipsis, with the author's name
  after a pipe. Titles are collapsed to one line, stripped of a trailing
  ` | Site Name`, and cut at a word boundary before they become filenames.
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

## Converting an older queue

If you used an earlier version of this plugin, your queue is full of tasks that link
straight out to the web, with no note behind them:

```markdown
- [ ] [Taking control of your atproto account](https://jola.dev/posts/...) #readme #atprotocol/myhub 📅 2026-08-18
```

Four commands convert those in place. **Run them in order, and look at the report each
one writes into the resource notes folder before running the next.**

| Command palette | What it does | What it changes |
|---|---|---|
| **Migrate v1 items: 0. preview** | Lists every line it would convert | Nothing. No network, no writes |
| **Migrate v1 items: 1. create resource notes** | Fetches and clips each URL into a note | Adds files only — your daily notes are untouched |
| **Migrate v1 items: 2. rewrite task lines** | Points each task at its new note | Rewrites the links, after backing up every note it touches |
| **Migrate v1 items: 3. re-tag #tagme notes** | Re-judges items that never got a project tag | Updates the note and its task line |

**Everything except the link is preserved**: the checkbox and its `✅` date, every tag
including ones you added by hand, the `📅` due date, the indentation, and the order.
Only the link portion of the line is replaced.

**Nothing calls the API except step 3.** The tags on those lines were decided when the
items were created; the conversion reuses them exactly rather than second-guessing
them, so steps 1 and 2 are free and cannot disagree with a judgement you already made.

**Notes are dated by the day the item entered the queue**, not the day you run the
conversion, so the folder stays in reading order.

**Safe to re-run.** A converted line contains a wikilink, and lines with wikilinks are
never matched — so a second run finds nothing to do rather than doing it twice.

### What it will and will not look at

Only files named `YYYY-MM-DD.md` inside the daily notes folder, and every line in
them. That boundary matters more than it sounds: a scan for "any task line tagged
`#readme`" would also rewrite worked examples inside your own documentation, and any
task line you pasted somewhere as a record rather than as a live item.

### The backups

Step 2 copies each daily note to `<resource notes folder>/_migration-backup/` before
changing it, as `2026-08-18.md.bak`.

**The `.bak` extension is deliberate.** A backup saved as `.md` is a markdown file
inside your vault, which means Tasks, Dataview, Bases and search all index it — and
every task you just converted appears twice, once in its real note and once in its
backup. Non-markdown files are not indexed. The copies stay readable, they sync, and
they are one rename away from being notes again.

An existing backup is never overwritten, so re-running step 2 cannot replace your
pre-conversion copy with a half-converted one.

Delete the folder when you are satisfied with the result.

### Before you run step 2

Close Obsidian on your other devices. Step 2 changes every daily note holding an old
item, all at once; two devices editing the same notes while sync catches up is how
duplicates get made.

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
  fetcher.ts      fetching a page and clipping it to markdown
  tagger.ts       the Claude API call
  noteCreator.ts  writing the resource note, and the duplicate index
  taskCreator.ts  building the task line
  settingsTab.ts  the settings pane
  types.ts        settings and shared shapes
```

Network calls go through Obsidian's `requestUrl` rather than `node-fetch` or the
Anthropic SDK: those are Node-only and would stop the plugin working on a phone.

There is exactly one runtime dependency, [Defuddle](https://github.com/kepano/defuddle),
and it is bundled into `main.js` — still nothing to install. The browser build is
imported deliberately (`defuddle/full`); the Node build needs a DOM library and would
force `isDesktopOnly: true`. Clipping takes `main.js` from about 19 KB to about 780 KB,
which matters only in that the vault syncs it to your phone.

The source folder deliberately sits **outside** the vault: `node_modules` holds
thousands of files and would bloat Obsidian's index. `scripts/install.mjs` is the
bridge between the two.

---

## Licence

MIT, Copyright (c) 2026 Mathew Lowry: see `LICENSE`.

The built plugin bundles other people's code: defuddle, and the libraries
defuddle's full build carries inside it (turndown, temml, mathml-to-latex,
@xmldom/xmldom), all MIT. The build writes their notices to
`THIRD-PARTY-NOTICES.txt` and puts the same text at the top of `main.js`, so
the notices travel with every copy. If defuddle is upgraded, the build warns:
re-check which libraries its full build carries (`esbuild.config.mjs`).
