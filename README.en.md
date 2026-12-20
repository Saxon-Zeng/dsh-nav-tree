# dsh-nav-tree — DSH sidebar navigation tree + session manager

[中文](README.md) | **English** — Sidebar navigation tree and session manager for DSH

DeepSeek Harness (DSH) ships a flat "Workspaces + Sessions" list in the left browsing region. This plugin replaces it with a **collapsible, groupable, draggable, searchable** navigation tree and adds **sidebar session management**: rename, archive, pin, copy the session ID, and open the workspace folder.

> Keywords: DSH sidebar navigation tree · sidebar session management · session manager · workspace tree · collapsible / group / drag / search / i18n (中文 · English · 日本語 · Español · Français · Deutsch · Русский · Português).

It is a DSH UI plugin (one Host half and one browser half) with **zero npm dependencies and no build step**: the JavaScript sources in this repository are the shipped artifacts — clone and install.

---

## Features

| Capability | Notes |
|---|---|
| Two views | Switch between **Tree** and **Flat**; the flat view keeps the native list |
| Collapse / watermark | Each node shows its **5 most recent** sessions; "Show N more sessions" adds 3 at a time, and collapsing resets it to 5. A collapsed row previews "Latest &lt;title&gt; · &lt;time&gt;" |
| Search | Filters across every level, uncategorized sessions included; search expands the tree |
| Groups | Create / rename / delete (deletion needs a second click and can be undone for 6 seconds); a group can be **bound** to a workspace |
| Drag and drop | Drag sessions into a group or onto "Uncategorized" to clear the placement, with an insertion line for ordering; workspace nodes can be dragged too (shows a parent override) |
| Ordering | Pinned first, then `updatedAt` descending — exactly by time, so a new session lands first |
| Colors | Pick a color per group or workspace; it is persisted with the rest of the state |
| Session row actions | Archive, pin, rename, copy the session ID, and a `⋯` menu |
| Open workspace folder | Hovering a workspace row, or a group row bound to a workspace, reveals 📂: click to open that directory in the system file manager (through DSH's own `desktopFiles`; nothing is written, no session attribute changes; rows without a real directory show no entry) |
| Top aggregate sections | "Running" → "Recent sessions" (a 24-hour window, at most 5) → "Pinned", all aggregated across workspaces and collapsible; the running and recent sections follow live state without touching session attributes, and clicking a row enters that session |
| Directory derivation | Workspaces whose paths nest are mounted as parent and child automatically (the nesting itself is the label — no row chip); a global switch turns it off |
| Persisted state | Collapse state, view mode, groups and placements, colors, and the derivation switch persist in Host storage across reloads and restarts |
| Internationalization | UI copy and plugin card metadata go through the DSH client locale service and follow **Settings → General → Language** immediately: 中文 / English / 日本語 / Español / Français / Deutsch / Русский / Português (the six non-baseline translations are first drafts) |
| Purely additive | Writes **no** workbench data file and **does not modify** DSH's own workspace or session registry; disabling the plugin loses only presentation state, and the native navigation stays intact |

---

## Install

### Option A: one-shot script (recommended)

```bash
git clone https://github.com/Saxon-Zeng/dsh-nav-tree.git
cd dsh-nav-tree
node scripts/install.mjs
```

The script performs exactly the manual steps below (idempotent, safe to re-run):

1. writes `"@saxonzeng/dsh-nav-tree": "link:<this repo>/plugin"` into the DSH profile's `package.json` → `dependencies`;
2. appends `"@saxonzeng/dsh-nav-tree"` to `dsh.profile.bundles` in the same file;
3. creates a directory junction / symlink at `node_modules/@saxonzeng/dsh-nav-tree` pointing to this repo's `plugin/`.

Common flags:

| Flag | Effect |
|---|---|
| `--profile <name>` | Install into one profile (prefers `desktop`, otherwise the only one) |
| `--all` | Install into every profile |
| `--copy` | **Copy** the files into `node_modules` instead of linking (for checkouts that may move, or where links are unavailable) |
| `--dry-run` | Print the plan and write nothing |
| `--uninstall` | Undo both config edits and remove the link |
| `--dsh-home <dir>` | DSH home directory (defaults to `~/.dsh`, or `$DSH_HOME`) |

> The script backs up the profile's `package.json` to `package.json.nav-tree.bak` before editing, and touches only this plugin's two entries.

### Option B: manual install

1. Edit `<DSH home>/profiles/<profile>/package.json`:

```jsonc
{
  "dependencies": {
    "@saxonzeng/dsh-nav-tree": "link:<absolute path to this repo>/plugin"
  },
  "dsh": {
    "profile": {
      "bundles": [
        "@saxonzeng/dsh-nav-tree"
      ]
    }
  }
}
```

2. Create the link (a directory junction on Windows; the parenthesized form needs no elevation):

```powershell
New-Item -ItemType Junction `
  -Path "<DSH home>\profiles\<profile>\node_modules\@saxonzeng\dsh-nav-tree" `
  -Target "<absolute path to this repo>\plugin"
```

```bash
# macOS / Linux
ln -s "<absolute path to this repo>/plugin" "<DSH home>/profiles/<profile>/node_modules/@saxonzeng/dsh-nav-tree"
```

### After installing: fully restart DSH Desktop

The Host row takes effect immediately (the bundle appears in the plugin list), but **the browser module graph is assembled when the Host starts**:

- after the first install you **must quit and restart DSH Desktop**; pressing `Ctrl+R` alone is **not** enough;
- afterwards, editing `plugin/client.js` needs no restart — HMR pushes it live (press `Ctrl+R` if the UI looks unchanged);
- editing `plugin/index.js` (the Host half) always needs a full restart.

---

## Verify the installation

1. After the restart, the left browsing region shows a collapsible **Workspaces** tree with a **Tree / Flat** switch in its header;
2. the DSH plugin manager lists the bundle `@saxonzeng/dsh-nav-tree` as `enabled`, sourced from this repo's `plugin/` directory;
3. the first run creates the state file described below. If the sidebar looks unchanged, check the DSH log for `nav-tree` errors.

---

## Uninstall

```bash
node scripts/install.mjs --uninstall
```

Or undo it by hand: remove the two profile entries, delete the `node_modules/@saxonzeng/dsh-nav-tree` link, and fully restart DSH Desktop.

---

## Data and privacy

- State is written **locally** in DSH storage: `<DSH home>/storages/nav_tree/state/sidebar.json` (one table, one key: collapse state / view mode / groups / session placements / colors / derivation switch);
- the plugin **makes no network requests** and reads no file outside the repository; the browser half reads and writes that state through DSH's authenticated same-origin channel `GET/PUT /api/nav-tree/state`;
- deleting that state file restores the factory view (groups and placements are lost; workspaces and sessions are untouched).

---

## Repository layout

```
plugin/                the plugin package
  package.json         manifest (description / keywords / icon / engines.dsh)
  index.js             Host half: the nav_tree storage domain + /api/nav-tree/state
  client.js            browser half: the tree that takes over sidebar.workspaces
                       (the 8-language UI dictionaries live here too)
  cordis.patch.yml     the bundle patch (a single insert row)
  locale/*.json        plugin card metadata (title / description / detail), 8 languages
  docs/DETAIL*.md      the plugin detail page, one file per language (a single image)
  docs/preview.svg     the detail image (text-free, shared by all languages)
  icon.svg             the plugin icon
scripts/install.mjs    the one-shot installer
README.md              Chinese README
README.en.md           this file
LICENSE                MIT
```

> Development material (the design document `docs/`, the clickable prototype `prototype/`, the verification scripts `tools/`, temporary output `tmp/`, and historical backups `*.bak`) is **not** published with the repository and is excluded through `.gitignore`.

---

## Known limitations

- The plugin occupies the `sidebar.workspaces` seat (`replaceRisk: shadows-shipped-ui`), so it **shadows DSH's own workspace browser**. A DSH upgrade that changes that seat contract may need an adaptation; if the sidebar misbehaves after upgrading, the uninstall steps restore the native navigation.
- It has only been tested on **DSH Desktop (Windows + Node ≥22)**; other forms are unverified.
- Version `0.2.0` (this release adds internationalization and plugin metadata) and still evolving: new features mostly change `client.js` only, and the Host half changes rarely.

---

## License

[MIT](LICENSE) © 2026 Saxon Zeng
