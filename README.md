# vaultn

A lightweight, local-first, cross-platform Markdown note-taking application built with **Tauri v2**, **Rust**, **React**, and **TypeScript**.

> **Status:** Early development — Phase 1 (core shell, vault management, and sandboxed file operations) in progress.

## Goals

- **Local-first & private:** Plain Markdown files stored on your disk. Zero telemetry, zero external network requests by default, strict Content Security Policy (CSP).
- **Lightweight:** Native WebView shell powered by Tauri v2 and a Rust backend instead of a bundled Chromium runtime.
- **Cross-platform:** Designed for Linux, Windows, and macOS (with mobile support planned later).
- **Minimal UI:** Clean, distraction-free 3-pane layout without heavy UI frameworks.

## Architecture & Security Principles

- Vault file operations are routed through custom Rust commands rather than exposing broad filesystem APIs to the frontend.
- Active vault boundaries are enforced on the Rust side using path canonicalization and symlink checks to prevent path traversal outside the selected vault.
- Application settings are kept separate from per-vault configuration (`.vaultn/`).

## Tech Stack

- **Backend:** Rust, Tauri v2
- **Frontend:** React, TypeScript, Vite, vanilla CSS (`tokens.css`)

## Development

### Prerequisites

- Rust toolchain (`cargo`, `rustc`)
- Node.js & npm
- Platform-specific [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/)

### Run locally

```bash
npm install
npm run tauri dev
```

### Build

```bash
npm run tauri build
```

## Roadmap

- **Phase 1:** 3-pane shell, vault selection, file/folder CRUD, tabbed plain-text editor, security baseline.
- **Phase 2:** CodeMirror 6 editor, Markdown preview, media handling.
- **Phase 3:** Visual canvas / diagram support and optional local-first AI integration via the Rust backend.

## License

This project is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**. See the [LICENSE](LICENSE) file for details.
