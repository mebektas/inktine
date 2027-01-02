export type SettingsSectionId =
  | "general"
  | "editor"
  | "appearance"
  | "vault"
  | "inksync"
  | "hotkeys"
  | "about";

export interface SettingCatalogEntry {
  settingId: string;
  section: SettingsSectionId;
  sectionLabel: string;
  title: string;
  description: string;
  keywords: string[];
  requiresVault?: boolean;
}

export const SETTINGS_SECTIONS: readonly {
  id: SettingsSectionId;
  label: string;
}[] = [
  { id: "general", label: "General" },
  { id: "editor", label: "Editor" },
  { id: "appearance", label: "Appearance" },
  { id: "vault", label: "Vault" },
  { id: "inksync", label: "Inksync" },
  { id: "hotkeys", label: "Hotkeys" },
  { id: "about", label: "About" },
];

export const SETTINGS_CATALOG: readonly SettingCatalogEntry[] = [
  // General (Language, Layout & Window)
  {
    settingId: "general.language",
    section: "general",
    sectionLabel: "General",
    title: "Language",
    description:
      "Choose the interface language (English, Turkish, Spanish, Russian, German, French, Italian).",
    keywords: [
      "language",
      "locale",
      "i18n",
      "translation",
      "dil",
      "turkish",
      "türkçe",
      "idioma",
      "español",
      "язык",
      "русский",
      "sprache",
      "deutsch",
      "langue",
      "français",
      "lingua",
      "italiano",
    ],
  },
  {
    settingId: "general.checkUpdatesOnStartup",
    section: "general",
    sectionLabel: "General",
    title: "Check for Updates on Startup",
    description:
      "Silently check GitHub Releases for newer versions when inktine opens.",
    keywords: [
      "update",
      "updates",
      "version",
      "release",
      "github",
      "güncelleme",
      "sürüm",
    ],
  },
  {
    settingId: "general.checkForUpdates",
    section: "general",
    sectionLabel: "General",
    title: "App Updates",
    description: "Check GitHub Releases for a newer version of inktine.",
    keywords: [
      "update",
      "updates",
      "check",
      "download",
      "release",
      "güncelleme",
      "kontrol",
    ],
  },
  {
    settingId: "general.zoomLevel",
    section: "general",
    sectionLabel: "General",
    title: "Window Zoom",
    description: "Scale the entire interface from 75% to 150%.",
    keywords: ["zoom", "scale", "size", "window", "dpi", "interface"],
  },
  {
    settingId: "general.swapSidebars",
    section: "general",
    sectionLabel: "General",
    title: "Swap Sidebars",
    description: "Place the primary sidebar on the right and secondary sidebar on the left.",
    keywords: ["sidebar", "swap", "left", "right", "layout", "flip"],
  },
  {
    settingId: "general.sidebarOpen",
    section: "general",
    sectionLabel: "General",
    title: "Primary Sidebar Visible",
    description: "Show or hide the primary sidebar dock.",
    keywords: ["sidebar", "explorer", "panel", "visible", "toggle"],
  },
  {
    settingId: "general.rightPanelOpen",
    section: "general",
    sectionLabel: "General",
    title: "Secondary Sidebar Visible",
    description: "Show or hide the secondary sidebar dock.",
    keywords: ["inspector", "right", "panel", "sidebar", "visible", "toggle"],
  },
  {
    settingId: "general.panelWidths",
    section: "general",
    sectionLabel: "General",
    title: "Panel Widths",
    description: "Reset left and right sidebar dock widths back to 260px.",
    keywords: ["width", "resize", "panel", "sidebar", "260"],
  },

  // Editor
  {
    settingId: "editor.fontFamily",
    section: "editor",
    sectionLabel: "Editor",
    title: "Editor Font Family",
    description: "Pick any installed system font for writing notes, or keep the default UI font.",
    keywords: ["font", "family", "typeface", "typography", "editor", "system"],
  },
  {
    settingId: "editor.readableLineWidth",
    section: "editor",
    sectionLabel: "Editor",
    title: "Readable Line Width",
    description: "Center note content in a comfortable 760px column instead of full pane width.",
    keywords: ["readable", "line", "width", "column", "center", "measure", "editor"],
  },
  {
    settingId: "editor.lineHeight",
    section: "editor",
    sectionLabel: "Editor",
    title: "Line Height",
    description: "Control vertical spacing between lines in the editor (1.2 to 2.2).",
    keywords: ["line", "height", "spacing", "leading", "editor"],
  },
  {
    settingId: "editor.tabSize",
    section: "editor",
    sectionLabel: "Editor",
    title: "Tab Size",
    description: "Number of spaces inserted when indenting with Tab (2, 4, or 8).",
    keywords: ["tab", "indent", "spaces", "size", "editor"],
  },
  {
    settingId: "editor.autoPairBrackets",
    section: "editor",
    sectionLabel: "Editor",
    title: "Auto-Pair Brackets",
    description: "Automatically close brackets, quotes, and backticks while typing.",
    keywords: ["brackets", "quotes", "autopair", "pair", "close", "editor"],
  },
  {
    settingId: "editor.wrapSelection",
    section: "editor",
    sectionLabel: "Editor",
    title: "Wrap Selection on Typing",
    description: "Wrap selected text when typing *, ~, =, `, $, quotes, or brackets.",
    keywords: ["wrap", "selection", "surround", "markdown", "brackets", "editor"],
  },
  {
    settingId: "editor.showInlineTitle",
    section: "editor",
    sectionLabel: "Editor",
    title: "Inline Note Title",
    description: "Show an editable file-name title header above each note.",
    keywords: ["title", "inline", "header", "filename", "rename", "editor"],
  },

  // Appearance & CSS Snippets
  {
    settingId: "appearance.theme",
    section: "appearance",
    sectionLabel: "Appearance",
    title: "Theme",
    description:
      "Follow system preference (Classic / Paper Light) or pick any dark or light theme.",
    keywords: [
      "theme",
      "dark",
      "light",
      "system",
      "mode",
      "color",
      "surface",
      "classic",
      "midnight",
      "slate",
      "nord",
      "gruvbox",
      "forest",
      "paper",
      "sepia",
    ],
    requiresVault: true,
  },
  {
    settingId: "appearance.useCustomAccent",
    section: "appearance",
    sectionLabel: "Appearance",
    title: "Theme Accent Color",
    description: "Override the default accent color for buttons, active tabs, and focus outlines.",
    keywords: ["accent", "highlight", "color", "custom", "rgb", "hex"],
    requiresVault: true,
  },
  {
    settingId: "appearance.accentColor",
    section: "appearance",
    sectionLabel: "Appearance",
    title: "Accent Color (RGB)",
    description: "Pick a custom highlight color or fine-tune Red, Green, and Blue channels.",
    keywords: ["rgb", "hex", "accent", "color", "picker", "slider"],
    requiresVault: true,
  },
  {
    settingId: "appearance.editorFontSize",
    section: "appearance",
    sectionLabel: "Appearance",
    title: "Editor Font Size",
    description: "Adjust Markdown editor typography size (11px to 28px).",
    keywords: ["font", "size", "typography", "editor", "text", "px"],
    requiresVault: true,
  },
  {
    settingId: "appearance.cssSnippets",
    section: "appearance",
    sectionLabel: "Appearance",
    title: "CSS Snippets",
    description: "Manage per-vault .css files inside .inktine/snippets/.",
    keywords: ["css", "snippets", "custom", "style", "emergency", "disable"],
    requiresVault: true,
  },

  // Vault
  {
    settingId: "vault.defaultNoteExtension",
    section: "vault",
    sectionLabel: "Vault",
    title: "Default Note Extension",
    description: "File extension appended when creating a note without one.",
    keywords: ["extension", "md", "markdown", "txt", "note", "default"],
    requiresVault: true,
  },
  {
    settingId: "vault.sortOrder",
    section: "vault",
    sectionLabel: "Vault",
    title: "File Tree Sort Order",
    description: "Controls how files and folders are ordered in the Explorer.",
    keywords: ["sort", "order", "name", "modified", "alphabetical", "explorer"],
    requiresVault: true,
  },
  {
    settingId: "vault.showHiddenFiles",
    section: "vault",
    sectionLabel: "Vault",
    title: "Show Hidden Files",
    description: "Show dotfiles and hidden folders in Explorer while keeping .inktine hidden.",
    keywords: ["hidden", "dotfiles", "show", "explorer", "inktine"],
    requiresVault: true,
  },
  {
    settingId: "vault.showAttachmentsFolder",
    section: "vault",
    sectionLabel: "Vault",
    title: "Show Attachments Folder",
    description: "Show or hide the vault attachments folder in Explorer.",
    keywords: ["attachments", "images", "media", "pdf", "folder", "hidden", "explorer"],
    requiresVault: true,
  },
  {
    settingId: "vault.attachmentsFolder",
    section: "vault",
    sectionLabel: "Vault",
    title: "Attachments Folder",
    description: "Open the local attachments directory in your system file manager.",
    keywords: ["attachments", "open", "folder", "images", "pdf", "media", "files"],
    requiresVault: true,
  },
  {
    settingId: "vault.cleanUnusedAttachments",
    section: "vault",
    sectionLabel: "Vault",
    title: "Clean Unused Attachments",
    description: "Scan for unreferenced media files in attachments/ and move them to Trash.",
    keywords: ["attachments", "unused", "orphan", "clean", "trash", "storage", "cleanup"],
    requiresVault: true,
  },
  {
    settingId: "vault.autoTrashUnusedAttachments",
    section: "vault",
    sectionLabel: "Vault",
    title: "Auto-Clean Unused Attachments",
    description: "Automatically move unreferenced attachments to OS Trash when closing or switching vaults.",
    keywords: ["attachments", "unused", "auto", "clean", "trash", "automatic", "cleanup"],
    requiresVault: true,
  },
  {
    settingId: "vault.unusedAttachmentGraceMinutes",
    section: "vault",
    sectionLabel: "Vault",
    title: "Attachment Protection Window",
    description: "Protect recently added attachments for a configurable number of minutes before auto-cleaning.",
    keywords: ["attachments", "grace", "delay", "minutes", "protection", "window", "auto"],
    requiresVault: true,
  },
  {
    settingId: "vault.excludedFolders",
    section: "vault",
    sectionLabel: "Vault",
    title: "Excluded Folders",
    description: "Hide specific folder names or paths from Explorer, watcher, and Inkbar.",
    keywords: ["exclude", "ignore", "folder", "node_modules", "filter", "hide", "inkbar"],
    requiresVault: true,
  },

  // Inksync
  {
    settingId: "inksync.connection",
    section: "inksync",
    sectionLabel: "Inksync",
    title: "Inksync Encrypted Git Sync",
    description:
      "Connect a private Git repository with client-side XChaCha20-Poly1305 and Argon2id encryption.",
    keywords: [
      "inksync",
      "sync",
      "git",
      "encrypted",
      "zero-knowledge",
      "backup",
      "remote",
      "github",
    ],
    requiresVault: true,
  },
  {
    settingId: "inksync.autoSync",
    section: "inksync",
    sectionLabel: "Inksync",
    title: "Automatic Background Sync",
    description:
      "Sync automatically when opening a vault and on a periodic background schedule.",
    keywords: ["inksync", "sync", "auto", "interval", "schedule", "background"],
    requiresVault: true,
  },
  {
    settingId: "inksync.security",
    section: "inksync",
    sectionLabel: "Inksync",
    title: "Inksync Passphrase & Keyring",
    description:
      "Manage OS Keyring passphrase storage, unlock sync, or disconnect the shadow repository.",
    keywords: [
      "inksync",
      "passphrase",
      "keyring",
      "password",
      "token",
      "disconnect",
      "security",
    ],
    requiresVault: true,
  },

  // Hotkeys
  {
    settingId: "hotkeys.bindings",
    section: "hotkeys",
    sectionLabel: "Hotkeys",
    title: "Keyboard Shortcuts",
    description: "Customize global keybindings with interactive key capture and conflict detection.",
    keywords: ["hotkeys", "keybindings", "shortcuts", "keyboard", "keys", "alt", "ctrl"],
  },

  // About
  {
    settingId: "about.info",
    section: "about",
    sectionLabel: "About",
    title: "About inktine",
    description: "Version, local-first zero-telemetry architecture, runtime info, and emergency CSS shortcut.",
    keywords: ["about", "version", "privacy", "telemetry", "local", "info", "emergency"],
  },
];

export function findSettingById(settingId: string): SettingCatalogEntry | undefined {
  return SETTINGS_CATALOG.find((entry) => entry.settingId === settingId);
}

export function filterSettingsCatalog(query: string): SettingCatalogEntry[] {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return [...SETTINGS_CATALOG];
  }
  const terms = needle.split(/\s+/).filter(Boolean);
  return SETTINGS_CATALOG.filter((entry) => {
    const haystack = [
      entry.title,
      entry.description,
      entry.sectionLabel,
      entry.settingId,
      ...entry.keywords,
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}
