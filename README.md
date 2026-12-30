# inktine

A lightweight, local-first, privacy-focused Markdown note-taking desktop application built with **Tauri v2**, **Rust**, **React**, **TypeScript**, and **CodeMirror 6**.

> **Status:** Active development (`v0.5.1`). Built for **Linux, Windows, and macOS**.

![inktine desktop workspace](docs/screenshots/preview.png)

## Why inktine?

- **Local-first and private by default:** Your notes live as plain Markdown files on your disk. Zero telemetry, zero external network requests, and a strict Content Security Policy (CSP).
- **Native desktop footprint:** Powered by Tauri v2 (system WebView + native Rust backend) instead of bundling an embedded Chromium runtime.
- **Modular core without arbitrary JS plugins:** Extensibility is built on typed internal registries (`EventBus`, `CommandRegistry`, `ViewRegistry`, `SidebarRegistry`) and user-managed, opt-in CSS snippets (`.inktine/snippets/*.css`).

## Implemented Features (`v0.5.1`)

- **CodeMirror 6 Markdown Editor:**
  - Live Preview, Source, and Reading modes with per-note mode persistence.
  - GFM tables, syntax-highlighted fenced code blocks, callouts (`> [!NOTE]`, `> [!WARNING]`, etc.), clickable links, clickable inline `#tag` pills, and superscript footnotes.
  - `[[wikilinks]]`, `[[Note#Heading]]`, and `[[Note|Alias]]` with live autocomplete, click-to-open/create, and atomic rename/move link refactoring integrated with Unified Undo.
  - Inline editable scrollable note title, nested right-click formatting & insert menus, typing helpers (auto-pair brackets, selection wrapping), and native in-note Find & Replace (`Ctrl+F` / `Ctrl+H` with case-sensitivity and regex).
- **Workspace, Indexing & Knowledge Graph:**
  - Custom frameless tonal-depth window, N-ary split panes, scrollbar-free connected browser tabs with drag-and-drop & pinning, and per-pane back/forward history.
  - Iconless Explorer tree with vertical indent guides, Pointer Events drag-and-drop, smart `YYYY-MM-DD` note creation, Create New Vault workflow, Bookmarks tree, and swappable left/right sidebar docks.
  - **Inkbar (`Alt+Enter` / `Ctrl+Shift+F`):** Single-box palette backed by an incremental Rust vault index (`Inkscan`) supporting fuzzy file/folder search (`Tab` scoping), `?` full-text content search (case-sensitivity, bounded regex, `path:` / `tag:` / `prop:` operators with jump-to-line), `>` commands, `,` settings jump, and `/` tag filtering.
  - **Active Inspector Panel:** Collapsible heading Outline (click-to-jump), YAML Frontmatter Properties editor with click-to-expand in-editor summary bar, live Word/Character/Line/Read-Time stats, plus on-demand Backlinks, Outgoing Links, and Tags dropdowns.
  - **Local & Global Graph View (`Ctrl+Shift+G`):** Dependency-free HTML5 `<canvas>` force-directed graph with zoom, pan, node dragging, neighbor highlighting, `#tag`/name filters, orphan toggle, and Local Graph depth (`1-3`).
- **Local Media & Attachments:**
  - Paste screenshots or copied files (`Ctrl+V`) and native OS drag-and-drop directly into the editor; saved atomically into `attachments/` (hidden in Explorer by default, managed in Settings with one-click unused-attachment cleanup).
  - Inline image previews, clickable PDF attachment cards, single-`Backspace` media removal, and dedicated Image (100% Fit + drag-to-pan) & lazy-loaded `pdfjs-dist` PDF preview tabs.
- **Inksync (Opt-in Zero-Knowledge Encrypted Git Sync):**
  - Client-side `XChaCha20-Poly1305` + `Argon2id` encryption for both file contents and filenames (`inksync.json`, `manifest.enc`, `blobs/<id>.enc`) inside an isolated shadow repository (`.inktine/inksync-repo/`).
  - System SSH / Git Credential Helper or OS Keyring-stored HTTPS Personal Access Token, 3-way conflict-safe merge (preserving both versions as conflict copies), automatic sync on open/interval, one-click footer sync, and `Settings > Inksync`.
- **Reliability & Personalization:**
  - `350ms` silent autosave with external file-watcher (`notify`) conflict detection (`mtime` + SHA-256 compare-and-swap).
  - Unified chronological Undo/Redo (`Mod+Z` / `Mod+Shift+Z`) spanning editor history, file operations, bookmarks, and settings.
  - Floating Settings modal, RGB Theme Engine with tonal presets (`Classic`, `Midnight OLED`, `Slate`, `Paper Light`), cross-platform system font picker, customizable Hotkeys, and opt-in CSS snippets with emergency disable (`Mod+Shift+Alt+C`).

## Security & Architecture Guarantees

- **Sandboxed Rust filesystem boundary:** All vault reads, writes, moves, and deletes run through custom Rust commands with path canonicalization, symlink rejection, bounded read limits, and atomic temp-file writes. Broad Tauri FS/shell plugins are never exposed to the frontend.
- **Zero `unsafe` Rust and strict frontend hygiene:** No `unsafe` blocks in `src-tauri/src/`, no `innerHTML` / `dangerouslySetInnerHTML` / `eval`, zero TypeScript `any`, and strict CSP (`script-src 'self'; object-src 'none'; frame-src 'none'`).
- **OS-verified media ingestion:** Drag-and-drop and clipboard file imports are validated directly inside Rust against extension allowlists and size caps (25 MB) without accepting arbitrary disk paths from the frontend.
- **Separated configuration:** Global preferences live in `app_config_dir/settings.json` (never leaking absolute vault paths across IPC), while per-vault metadata stays isolated in `<vault>/.inktine/`.

## Tech Stack

- **Backend:** Rust, Tauri v2, `notify`, `trash`, `regex`, `serde`, `chacha20poly1305`, `argon2`, `zeroize`, `keyring`
- **Frontend:** React 19, TypeScript (strict), CodeMirror 6, `pdfjs-dist`, Vite, modular vanilla CSS (`src/styles/`)

## Development

### Prerequisites

- Rust toolchain (`rustup`, `cargo`, `rustc`)
- Node.js & npm
- Platform-specific [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/)

### Run locally

```bash
npm install
npm run tauri dev
```

### Verify tests, lints, and build

```bash
cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
npm test
npm run build
```

### Build desktop bundle

```bash
npm run tauri build
```

## Roadmap

- **`v0.5.1` (Current - First Public Binary Release):** Automated 3-platform GitHub Actions CI & release pipeline (`.AppImage`, `.deb`, `.exe`, `.dmg` + `SHA256SUMS.txt`) and Inksync (Client-side Zero-Knowledge Encrypted Git Sync with `XChaCha20-Poly1305`, `Argon2id`, OS Keyring, SHA-1/SHA-256 Git auto-detection, and bottom-right countdown/synced status indicator).
- **`v0.6` - `v0.8`:** Diagram Studio (Excalidraw canvas + offline Mermaid), local Calendar/Agenda with standalone background notifier, and strictly folder-scoped opt-in AI assistant.

## License

This project is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**. See the [LICENSE](LICENSE) file for details.
