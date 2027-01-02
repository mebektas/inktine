# inktine

A lightweight, local-first, privacy-focused Markdown notebook for **Linux, Windows, and macOS**, built with **Tauri v2**, **Rust**, **React 19**, **TypeScript**, and **CodeMirror 6**.

> **Latest Release:** `v1.0` | **License:** AGPL-3.0 | **Zero Telemetry**

![inktine dark workspace](docs/screenshots/preview.png)

| Sepia Theme & Inkbar Palette | Gruvbox Theme & Global Graph View |
| :---: | :---: |
| ![inktine sepia theme and Inkbar](docs/screenshots/preview-inkbar.png) | ![inktine global graph view](docs/screenshots/preview-graph.png) |

---

## Download & Install

Pre-built binaries and SHA-256 checksums are published on the [GitHub Releases](https://github.com/mebektas/inktine/releases) page.

| Platform | Package | Notes |
| --- | --- | --- |
| **Linux (Any distro)** | `inktine_*_x86_64.AppImage` | Self-contained Anylinux AppImage (`sharun` + `uruntime`). Bundles GTK3, WebKit2GTK, and runtime libs; works across Arch, Fedora, Debian, Ubuntu, NixOS, and musl distros without `libfuse2`, with optional `zsync` delta updates. |
| **Linux (Debian / Ubuntu)** | `inktine_*_amd64.deb` | Lightweight system package using host WebKit2GTK (`sudo apt install ./inktine_*.deb`). |
| **Windows (x64)** | `inktine_*_x64-setup.exe` | NSIS installer. SmartScreen may warn on unsigned community builds (**More info -> Run anyway**). Automatically adapts frameless window corners on Windows 10 and Windows 11. |
| **macOS (Apple Silicon)** | `inktine_*_aarch64.dmg` | Drag `inktine.app` to Applications, then clear quarantine once: `xattr -cr /Applications/inktine.app`. |

### Verify Download Checksums

```bash
sha256sum -c SHA256SUMS.txt --ignore-missing
```

---

## Why inktine?

- **Local-first and private by default:** Your notes live as plain `.md` files on your disk. Zero telemetry, zero analytics, and a strict Content Security Policy (`script-src 'self'`). The only background network call is the optional update check (toggleable anytime in `Settings > General`, plus opt-in `zsync` delta updates on Linux AppImage).
- **Native desktop footprint:** Powered by Tauri v2 (native Rust backend + system WebView) with bundled offline typography (`IBM Plex Sans` & `JetBrains Mono`) and unified `Lucide` icons.
- **Modular core without arbitrary JS plugins:** Extensibility uses typed internal registries (`EventBus`, `CommandRegistry`, `ViewRegistry`, `SidebarRegistry`) and user-managed CSS snippets (`.inktine/snippets/*.css`).

---

## Features (`v1.0`)

- **CodeMirror 6 Markdown Editor:**
  - Live Preview, Source, and Reading modes with per-note mode persistence.
  - **Interactive Visual Tables:** Edit cells directly in-place, add rows and columns with visual `+` buttons, align/delete via row & column menus, toggle clickable `[ ]` / `[x]` checkboxes inside table cells, and switch any table to raw Markdown with `</>` right inside Live Preview.
  - **Enhanced Fenced Code Blocks:** Syntax-highlighted blocks with a persistent language badge & one-click **Copy** header and auto-collapsing ```` ``` ```` fence lines that reopen when editing the first or last line.
  - Callouts (`> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`), clickable links, clickable inline `#tag` pills, superscript footnotes, `[[wikilinks]]` (`[[Note#Heading]]`, `[[Note|Alias]]`) with live autocomplete and atomic rename/move refactoring, and in-note Find & Replace (`Ctrl+F` / `Ctrl+H`).
- **Workspace, Inkbar & Knowledge Graph:**
  - Frameless tonal-depth workspace with N-ary split panes, scrollbar-free connected tabs, iconless Files tree, Bookmarks, and swappable left/right sidebars.
  - **Inkbar (`Alt+Enter` / `Ctrl+Shift+F`):** Single-box palette powered by an incremental Rust vault index (`Inkscan`) supporting fuzzy file/folder search (`Tab` scoping), `?` full-text search (case-sensitivity, bounded regex, `path:` / `tag:` / `prop:` operators with jump-to-line), `>` commands, `,` settings jump, and `/` tag filtering.
  - **Active Inspector:** Heading Outline, YAML Frontmatter Properties editor, live Word/Character/Line/Read-Time stats, Backlinks, Outgoing Links, and Tags.
  - **Local & Global Graph View (`Ctrl+Shift+G`):** Dependency-free HTML5 `<canvas>` force-directed graph with zoom, pan, node dragging, neighbor highlighting, filters, and Local Graph depth (`1-3`).
- **Local Media & Automatic Attachment Hygiene:**
  - Paste screenshots/files (`Ctrl+V`) or drag-and-drop into `attachments/` with inline image previews, PDF cards, and dedicated Image & lazy-loaded PDF preview tabs.
  - **Automatic Unused Attachment Cleanup:** Safely moves unreferenced files in `attachments/` to OS Trash on vault close/switch with a user-configurable protection window (`Settings > Vault`).
- **Inksync (Opt-In Zero-Knowledge Encrypted Git Sync):**
  - Client-side `XChaCha20-Poly1305` + `Argon2id` encryption for both filenames and file contents inside an isolated shadow repository (`.inktine/inksync-repo/`).
  - Supports SSH / Git Credential Helper or OS Keyring-stored HTTPS Personal Access Tokens, SHA-1 & SHA-256 Git remotes, 3-way conflict-safe merge, custom idle auto-sync countdown, device-local themes, and an unobtrusive workspace-corner status indicator.
- **Personalization & 7 Languages:**
  - **8 Curated Color Themes:** 6 dark palettes (`Classic`, `Midnight`, `Slate`, `Nord`, `Gruvbox`, `Forest`) + 2 light palettes (`Paper Light`, `Sepia`), `System` mode pairing, RGB custom accent picker, and CSS snippets (`Mod+Shift+Alt+C` emergency disable).
  - **7 Built-In Languages:** English, Türkçe, Español, Русский, Deutsch, Français, and Italiano (`Settings > General`).

---

## Dependencies

### Runtime Dependencies (End Users)

| Component | Requirement |
| --- | --- |
| **Linux (`.AppImage`)** | None required (GTK3, WebKit2GTK, `bwrap`, and shared libs are bundled inside the Anylinux AppImage; no `libfuse2` needed). |
| **Linux (`.deb`)** | `libwebkit2gtk-4.1`, `libgtk-3`, `libayatana-appindicator3` (resolved automatically by `apt`). |
| **Windows / macOS** | Built-in OS WebView (WebView2 on Windows 10/11, WKWebView on macOS). |
| **Inksync (Optional)** | System `git` CLI in `PATH` and an OS Keyring daemon (GNOME Keyring / KWallet on Linux, Windows Credential Manager, macOS Keychain). |

### Build-from-Source Dependencies (Developers)

- **Toolchains:** Rust stable (`rustup`, `cargo`, `rustc` with `clippy`), Node.js `24+`, and `npm`.
- **Linux (Debian / Ubuntu):**
  ```bash
  sudo apt install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf libxdo-dev libssl-dev libgtk-3-dev
  ```
- **Linux (Arch):**
  ```bash
  sudo pacman -S --needed base-devel webkit2gtk-4.1 gtk3 libappindicator-gtk3 librsvg xdotool dbus openssl
  ```
- **Windows / macOS:** Platform-specific [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/) (MSVC Build Tools on Windows, Xcode Command Line Tools on macOS).
- **Core Stack:**
  - **Rust Backend:** `tauri` v2, `tauri-plugin-dialog`, `serde`, `serde_json`, `notify`, `trash`, `regex`, `chacha20poly1305`, `argon2`, `zeroize`, `base64`, `keyring-core` (+ `dbus-secret-service-keyring-store`, `apple-native-keyring-store`, `windows-native-keyring-store`).
  - **Frontend:** React 19, TypeScript (strict), CodeMirror 6, `lucide-react`, `pdfjs-dist`, `@fontsource/ibm-plex-sans`, `@fontsource/jetbrains-mono`, Vite.

---

## Development

```bash
# Install frontend dependencies
npm install

# Start desktop dev app
npm run tauri dev

# Run all verification gates
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked -- -D warnings
npm test
npm run build

# Build native desktop bundle
npm run tauri build
```

---

## Security Guarantees

- **Sandboxed Rust filesystem boundary:** All vault I/O runs through custom Rust commands with path canonicalization, symlink rejection, bounded reads, and atomic temp-file writes.
- **Zero `unsafe` Rust and strict frontend hygiene:** Zero `unsafe` blocks in `src-tauri/src/`, zero `innerHTML` / `dangerouslySetInnerHTML` / `eval`, zero TypeScript `any`, and strict CSP.
- **Separated configuration:** Global settings live in `app_config_dir/settings.json` (never exposing absolute vault paths across IPC); per-vault metadata stays inside `<vault>/.inktine/`.

---

## Roadmap

- **`v1.0` (Current):** Ink & Paper identity (`IBM Plex Sans`, `JetBrains Mono`, unified `Lucide` icons), 8 themes, 7 languages, interactive Live Preview tables & upgraded code blocks, configurable auto unused-attachment cleanup, Windows 10 corner fix, Inksync, and Anylinux-AppImage packaging.
- **`v1.1` - `v1.3`:** Diagram Studio (Excalidraw canvas + offline Mermaid), local Calendar/Agenda with standalone background notifier, and strictly folder-scoped opt-in AI assistant.

## License

Licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**. See [LICENSE](LICENSE).
