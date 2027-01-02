import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";

export const inktineEditorTheme: Extension = EditorView.theme({
  "&": {
    height: "auto",
    minHeight: "100%",
    backgroundColor: "var(--bg-elevated)",
    color: "var(--text-primary)",
    fontFamily: "var(--editor-font-family)",
    fontSize: "var(--editor-font-size)",
  },
  "&.cm-focused": {
    outline: "none",
  },
  ".cm-scroller": {
    overflow: "visible",
    fontFamily: "inherit",
    lineHeight: "var(--editor-line-height)",
  },
  ".cm-content": {
    padding: "var(--space-3) var(--space-6) var(--space-6)",
    caretColor: "var(--text-bright)",
    minHeight: "100%",
  },
  ".cm-line": {
    padding: "1px 0",
  },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftColor: "var(--text-bright)",
    borderLeftWidth: "1.5px",
  },
  // Place translucent selection overlay above opaque block backgrounds (code
  // blocks, quotes, tables) while staying beneath the cursor layer.
  ".cm-selectionLayer": {
    zIndex: "1 !important",
    pointerEvents: "none",
  },
  ".cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, ::selection":
    {
      backgroundColor: "var(--accent-muted)",
    },
  ".cm-activeLine": {
    backgroundColor: "transparent",
  },
  ".cm-placeholder": {
    color: "var(--text-muted)",
  },
  ".cm-gutters": {
    backgroundColor: "var(--bg-elevated)",
    color: "var(--text-muted)",
    border: "none",
  },
  /* Inline code */
  ".cm-lp-inline-code": {
    fontFamily: "var(--font-mono)",
    fontSize: "0.9em",
    backgroundColor: "var(--editor-inline-code-bg)",
    borderRadius: "4px",
    padding: "1px 5px",
  },
  /* Highlight (==text==) */
  ".cm-lp-highlight": {
    backgroundColor: "var(--editor-highlight-bg)",
    borderRadius: "3px",
    padding: "0 2px",
  },
  /* Markdown comments (%%comment%%) */
  ".cm-lp-comment": {
    color: "var(--text-muted)",
    fontStyle: "italic",
  },
  /* Inline math ($x + y$) */
  ".cm-lp-math": {
    fontFamily: "var(--font-mono)",
    fontSize: "0.93em",
    color: "var(--syntax-type)",
    backgroundColor: "var(--editor-inline-code-bg)",
    borderRadius: "4px",
    padding: "1px 4px",
  },
  /* Genuine inline Markdown links ([label](url)), autolinks, and bare URLs */
  ".cm-lp-link, .cm-lp-link *": {
    color: "var(--accent-text)",
    textDecoration: "underline",
    textDecorationColor: "var(--accent-muted)",
    textUnderlineOffset: "3px",
    cursor: "pointer",
  },
  ".cm-lp-link-title, .cm-lp-link-title span": {
    color: "var(--text-secondary)",
  },
  /* Blockquote */
  ".cm-lp-quote-line": {
    borderLeft: "3px solid var(--editor-quote-border)",
    backgroundColor: "var(--editor-quote-bg)",
    paddingLeft: "12px",
    paddingRight: "8px",
    color: "var(--text-secondary)",
  },
  /* YAML frontmatter: sleek collapsed summary bar + lightweight raw edit lines */
  ".cm-lp-fm-bar": {
    display: "flex",
    alignItems: "center",
    gap: "6px",
    padding: "4px 2px 8px",
    marginBottom: "6px",
    borderBottom: "1px solid var(--border-subtle)",
    fontSize: "var(--text-xs)",
    color: "var(--text-muted)",
    userSelect: "none",
  },
  ".cm-lp-fm-bar.is-editable": {
    cursor: "pointer",
  },
  ".cm-lp-fm-bar.is-editable:hover .cm-lp-fm-label": {
    color: "var(--text-primary)",
  },
  ".cm-lp-fm-label": {
    fontWeight: "600",
    color: "var(--text-secondary)",
    flexShrink: "0",
  },
  ".cm-lp-fm-count": {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    height: "16px",
    padding: "0 5px",
    borderRadius: "3px",
    backgroundColor: "var(--bg-hover)",
    color: "var(--text-secondary)",
    fontSize: "10px",
    fontWeight: "600",
    flexShrink: "0",
  },
  ".cm-lp-fm-keys": {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    minWidth: "0",
    fontFamily: "var(--font-mono)",
    fontSize: "11px",
    color: "var(--text-muted)",
  },
  ".cm-lp-frontmatter-line": {
    fontFamily: "var(--font-mono)",
    fontSize: "0.86em",
    lineHeight: "1.55",
    color: "var(--text-secondary)",
    paddingLeft: "10px",
    borderLeft: "2px solid var(--border-strong)",
  },
  // Neutralize accidental Lezer SetextHeading2 / link styles inside YAML lines
  ".cm-lp-frontmatter-line *": {
    fontSize: "inherit !important",
    fontWeight: "400 !important",
    lineHeight: "inherit !important",
    color: "inherit",
    textDecoration: "none !important",
  },
  ".cm-lp-frontmatter-fence": {
    color: "var(--text-muted)",
    opacity: "0.65",
  },
  ".cm-lp-frontmatter-key": {
    color: "var(--accent-text) !important",
    fontWeight: "500 !important",
  },
  /* Footnote superscripts (`[^1]` -> `¹`) and definitions (`[^1]:` -> `1:`) */
  ".cm-lp-footnote-ref": {
    verticalAlign: "super",
    fontSize: "0.72em",
    lineHeight: "0",
    fontWeight: "600",
    color: "var(--accent-text)",
    padding: "0 1px",
  },
  ".cm-lp-footnote-raw": {
    color: "var(--accent-text)",
    fontFamily: "var(--font-mono)",
    fontSize: "0.88em",
  },
  ".cm-lp-footnote-def": {
    color: "var(--accent-text)",
    fontWeight: "600",
    fontSize: "0.86em",
  },
  /* Unified Fenced Code Blocks (single seamless card) */
  ".cm-lp-codeblock-line": {
    fontFamily: "var(--font-mono)",
    fontSize: "0.9em",
    lineHeight: "1.6",
    backgroundColor: "var(--editor-code-bg)",
    paddingLeft: "14px",
    paddingRight: "14px",
    borderLeft: "1px solid var(--border-subtle)",
    borderRight: "1px solid var(--border-subtle)",
  },
  ".cm-lp-codeblock-first": {
    position: "relative",
    borderTop: "1px solid var(--border-subtle)",
    borderTopLeftRadius: "var(--radius)",
    borderTopRightRadius: "var(--radius)",
    paddingTop: "7px",
    paddingBottom: "3px",
    paddingRight: "84px",
    minHeight: "30px",
  },
  ".cm-lp-codeblock-last": {
    borderBottom: "1px solid var(--border-subtle)",
    borderBottomLeftRadius: "var(--radius)",
    borderBottomRightRadius: "var(--radius)",
    paddingBottom: "6px",
    minHeight: "14px",
  },
  ".cm-lp-codeblock-fence-clean": {
    color: "var(--text-muted)",
  },
  ".cm-lp-codeblock-fence-text": {
    color: "var(--text-muted)",
    fontSize: "0.86em",
    opacity: "0.82",
  },
  ".cm-lp-codeblock-lang-text": {
    fontFamily: "var(--font-sans)",
    fontSize: "11.5px",
    fontWeight: "500",
    color: "var(--text-muted)",
    letterSpacing: "0.01em",
  },
  ".cm-lp-codeblock-copy": {
    position: "absolute",
    top: "4px",
    right: "8px",
    display: "inline-flex",
    alignItems: "center",
    gap: "5px",
    height: "22px",
    padding: "0 7px",
    borderRadius: "var(--radius-sm)",
    border: "none",
    background: "transparent",
    color: "var(--text-muted)",
    fontFamily: "var(--font-sans)",
    fontSize: "11.5px",
    fontWeight: "500",
    cursor: "pointer",
    userSelect: "none",
  },
  ".cm-lp-codeblock-copy:hover": {
    backgroundColor: "var(--bg-hover)",
    color: "var(--text-bright)",
  },
  ".cm-lp-codeblock-copy.is-copied": {
    color: "var(--callout-tip)",
  },
  /* Task checkboxes */
  ".cm-lp-task-checkbox": {
    verticalAlign: "middle",
    margin: "0 6px 0 0",
    accentColor: "var(--accent)",
    cursor: "pointer",
  },
  /* Horizontal rule */
  ".cm-lp-hr-line": {
    paddingTop: "10px",
    paddingBottom: "10px",
  },
  ".cm-lp-hr-bar": {
    display: "block",
    width: "100%",
    height: "1px",
    backgroundColor: "var(--border-strong)",
  },
  /* Callouts (> [!NOTE], [!TIP], [!IMPORTANT], [!WARNING], [!CAUTION]) */
  ".cm-lp-callout-line": {
    paddingLeft: "14px",
    paddingRight: "14px",
    borderLeft: "3px solid var(--accent)",
    backgroundColor: "var(--callout-note-bg)",
    color: "var(--text-primary)",
  },
  ".cm-lp-callout-first": {
    borderTopLeftRadius: "var(--radius)",
    borderTopRightRadius: "var(--radius)",
    paddingTop: "8px",
  },
  ".cm-lp-callout-last": {
    borderBottomLeftRadius: "var(--radius)",
    borderBottomRightRadius: "var(--radius)",
    paddingBottom: "8px",
  },
  ".cm-lp-callout-header": {
    fontWeight: "600",
    color: "var(--text-bright)",
  },
  ".cm-lp-callout-badge": {
    display: "inline-flex",
    alignItems: "center",
    gap: "6px",
    verticalAlign: "middle",
    marginRight: "6px",
    fontWeight: "600",
  },
  ".cm-lp-callout-icon": {
    flexShrink: "0",
  },
  ".cm-lp-callout-note": {
    borderLeftColor: "var(--accent)",
    backgroundColor: "var(--callout-note-bg)",
  },
  ".cm-lp-callout-badge-note": {
    color: "var(--accent-text)",
  },
  ".cm-lp-callout-tip": {
    borderLeftColor: "var(--callout-tip)",
    backgroundColor: "var(--callout-tip-bg)",
  },
  ".cm-lp-callout-badge-tip": {
    color: "var(--callout-tip)",
  },
  ".cm-lp-callout-important": {
    borderLeftColor: "var(--callout-important)",
    backgroundColor: "var(--callout-important-bg)",
  },
  ".cm-lp-callout-badge-important": {
    color: "var(--callout-important)",
  },
  ".cm-lp-callout-warning": {
    borderLeftColor: "var(--warning)",
    backgroundColor: "var(--callout-warning-bg)",
  },
  ".cm-lp-callout-badge-warning": {
    color: "var(--warning)",
  },
  ".cm-lp-callout-danger": {
    borderLeftColor: "var(--danger)",
    backgroundColor: "var(--callout-danger-bg)",
  },
  ".cm-lp-callout-badge-danger": {
    color: "var(--danger)",
  },
  /* Interactive Markdown tables (rendered widget + source editing) */
  ".cm-lp-table-shell": {
    position: "relative",
    margin: "10px 0",
    display: "flex",
    flexDirection: "column",
    gap: "4px",
  },
  ".cm-lp-table-top-bar": {
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-end",
    paddingRight: "26px",
    height: "22px",
    opacity: "0",
    transition: "opacity 120ms var(--ease-out)",
  },
  ".cm-lp-table-shell:hover .cm-lp-table-top-bar, .cm-lp-table-shell:focus-within .cm-lp-table-top-bar": {
    opacity: "1",
  },
  ".cm-lp-table-raw-btn": {
    height: "20px",
    padding: "0 7px",
    borderRadius: "var(--radius-sm)",
    backgroundColor: "var(--bg-surface)",
    border: "1px solid var(--border-subtle)",
    color: "var(--text-muted)",
    fontFamily: "var(--font-mono)",
    fontSize: "11px",
    lineHeight: "1",
    cursor: "pointer",
  },
  ".cm-lp-table-raw-btn:hover": {
    color: "var(--text-bright)",
    borderColor: "var(--border-strong)",
    backgroundColor: "var(--bg-surface-2)",
  },
  ".cm-lp-table-main-row": {
    display: "flex",
    alignItems: "stretch",
    gap: "4px",
  },
  ".cm-lp-table-wrap": {
    flex: "1",
    minWidth: "0",
    overflowX: "auto",
    border: "1px solid var(--editor-table-border)",
    borderRadius: "var(--radius)",
  },
  ".cm-lp-table": {
    width: "100%",
    borderCollapse: "collapse",
    fontSize: "0.94em",
    lineHeight: "1.5",
  },
  ".cm-lp-table thead tr": {
    backgroundColor: "var(--editor-table-header-bg)",
  },
  ".cm-lp-table tbody tr:nth-child(even)": {
    backgroundColor: "var(--editor-table-stripe-bg)",
  },
  ".cm-lp-table-cell": {
    position: "relative",
    padding: "6px 10px",
    borderBottom: "1px solid var(--border-subtle)",
    borderRight: "1px solid var(--border-subtle)",
    verticalAlign: "top",
    minWidth: "88px",
  },
  ".cm-lp-table-shell.is-editable .cm-lp-table-cell": {
    cursor: "text",
  },
  ".cm-lp-table-shell.is-editable .cm-lp-table-cell:hover": {
    backgroundColor: "var(--bg-hover)",
  },
  ".cm-lp-table-cell:last-child": {
    borderRight: "none",
  },
  ".cm-lp-table tbody tr:last-child .cm-lp-table-cell": {
    borderBottom: "none",
  },
  ".cm-lp-table th.cm-lp-table-cell": {
    fontWeight: "600",
    color: "var(--text-bright)",
    borderBottom: "1px solid var(--editor-table-border)",
  },
  ".cm-lp-table-cell-inner": {
    display: "flex",
    alignItems: "flex-start",
    gap: "4px",
    minHeight: "22px",
  },
  ".cm-lp-table-cell-content": {
    flex: "1",
    minWidth: "0",
    wordBreak: "break-word",
  },
  ".cm-lp-table-cell.is-cell-editing": {
    boxShadow: "inset 0 0 0 1.5px var(--border-focus)",
    backgroundColor: "var(--bg-input)",
  },
  ".cm-lp-table-cell-content.is-editing-inline": {
    outline: "none",
    whiteSpace: "pre-wrap",
    minHeight: "1.5em",
  },
  ".cm-lp-table-cell-content.is-editing-inline:focus-visible": {
    outline: "none",
  },
  ".cm-lp-table-checkbox": {
    verticalAlign: "middle",
    margin: "0 5px 0 0",
    accentColor: "var(--accent)",
    cursor: "pointer",
  },
  ".cm-lp-table-grip-btn": {
    flexShrink: "0",
    width: "18px",
    height: "18px",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: "4px",
    border: "none",
    background: "transparent",
    color: "var(--text-muted)",
    fontSize: "12px",
    lineHeight: "1",
    opacity: "0",
    cursor: "pointer",
    transition: "opacity 100ms var(--ease-out)",
  },
  ".cm-lp-table-cell:hover .cm-lp-table-grip-btn, .cm-lp-table-cell:focus-within .cm-lp-table-grip-btn": {
    opacity: "1",
  },
  ".cm-lp-table-grip-btn:hover": {
    backgroundColor: "var(--bg-active)",
    color: "var(--text-bright)",
  },
  ".cm-lp-table-add-col-zone": {
    width: "26px",
    flexShrink: "0",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  ".cm-lp-table-add-row-zone": {
    height: "24px",
    marginRight: "26px",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  ".cm-lp-table-add-icon-btn": {
    width: "20px",
    height: "20px",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: "999px",
    border: "1px solid var(--border-strong)",
    backgroundColor: "var(--bg-surface)",
    color: "var(--text-secondary)",
    fontSize: "13px",
    lineHeight: "1",
    cursor: "pointer",
    opacity: "0",
    transition: "opacity 120ms var(--ease-out), transform 120ms var(--ease-out)",
  },
  ".cm-lp-table-add-col-zone:hover .cm-lp-table-add-icon-btn, .cm-lp-table-add-row-zone:hover .cm-lp-table-add-icon-btn, .cm-lp-table-shell:focus-within .cm-lp-table-add-icon-btn": {
    opacity: "1",
  },
  ".cm-lp-table-add-icon-btn:hover": {
    backgroundColor: "var(--bg-surface-2)",
    borderColor: "var(--accent)",
    color: "var(--text-bright)",
    transform: "scale(1.06)",
  },
  ".cm-lp-align-left": {
    textAlign: "left",
  },
  ".cm-lp-align-center": {
    textAlign: "center",
  },
  ".cm-lp-align-right": {
    textAlign: "right",
  },
  ".cm-lp-table-link": {
    color: "var(--accent-text)",
    textDecoration: "underline",
    cursor: "pointer",
  },
  ".cm-lp-table-source-line": {
    fontFamily: "var(--font-mono)",
    fontSize: "0.92em",
    lineHeight: "1.55",
  },
  ".cm-lp-table-source-header": {
    fontWeight: "600",
    color: "var(--text-bright)",
  },
  ".cm-lp-image-card": {
    margin: "10px 0",
    padding: "0",
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: "6px",
  },
  ".cm-lp-image-card.is-editable": {
    cursor: "pointer",
  },
  ".cm-lp-image-wrap": {
    position: "relative",
    display: "inline-flex",
    maxWidth: "100%",
    borderRadius: "var(--radius)",
    overflow: "hidden",
    border: "1px solid var(--border-subtle)",
    backgroundColor: "var(--bg-base)",
  },
  ".cm-lp-image-el": {
    display: "block",
    maxWidth: "100%",
    maxHeight: "480px",
    width: "auto",
    height: "auto",
    objectFit: "contain",
  },
  ".cm-lp-image-open-btn": {
    position: "absolute",
    top: "8px",
    right: "8px",
    padding: "3px 8px",
    borderRadius: "var(--radius)",
    border: "1px solid var(--border-strong)",
    backgroundColor: "var(--bg-surface)",
    color: "var(--text-bright)",
    fontSize: "var(--text-xs)",
    fontFamily: "var(--font-sans)",
    cursor: "pointer",
    opacity: "0",
    transition: "opacity 120ms ease",
  },
  ".cm-lp-image-wrap:hover .cm-lp-image-open-btn, .cm-lp-image-open-btn:focus-visible": {
    opacity: "1",
  },
  ".cm-lp-image-caption": {
    fontSize: "var(--text-xs)",
    color: "var(--text-muted)",
    lineHeight: "1.4",
  },
  ".cm-lp-image-loading, .cm-lp-image-missing": {
    display: "inline-flex",
    alignItems: "center",
    padding: "6px 10px",
    borderRadius: "var(--radius)",
    border: "1px solid var(--border-subtle)",
    backgroundColor: "var(--bg-base)",
    color: "var(--text-muted)",
    fontFamily: "var(--font-mono)",
    fontSize: "var(--text-xs)",
  },
  ".cm-lp-pdf-wrap": {
    margin: "8px 0",
    display: "flex",
    alignItems: "center",
  },
  ".cm-lp-pdf-card": {
    display: "inline-flex",
    alignItems: "center",
    gap: "8px",
    maxWidth: "100%",
    padding: "7px 12px",
    borderRadius: "var(--radius)",
    border: "1px solid var(--border-subtle)",
    backgroundColor: "var(--bg-base)",
    color: "var(--text-bright)",
    fontFamily: "var(--font-sans)",
    fontSize: "var(--text-sm)",
    cursor: "pointer",
  },
  ".cm-lp-pdf-card:hover": {
    borderColor: "var(--accent)",
    backgroundColor: "var(--bg-hover)",
  },
  ".cm-lp-pdf-icon": {
    display: "inline-flex",
    alignItems: "center",
    color: "var(--accent)",
    flexShrink: "0",
  },
  ".cm-lp-pdf-name": {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontWeight: "500",
  },
  ".cm-lp-pdf-badge": {
    flexShrink: "0",
    padding: "1px 5px",
    borderRadius: "var(--radius)",
    backgroundColor: "var(--accent-muted)",
    color: "var(--text-bright)",
    fontFamily: "var(--font-mono)",
    fontSize: "10px",
    fontWeight: "600",
    letterSpacing: "0.04em",
  },
  ".cm-search-match": {
    backgroundColor: "var(--editor-highlight-bg)",
    borderRadius: "2px",
  },
  ".cm-search-match-active": {
    backgroundColor: "var(--accent-muted)",
    outline: "1px solid var(--accent)",
    borderRadius: "2px",
  },
});

const inktineHighlightStyle = HighlightStyle.define([
  {
    tag: tags.heading1,
    color: "var(--text-bright)",
    fontWeight: "700",
    fontSize: "1.78em",
    lineHeight: "1.3",
  },
  {
    tag: tags.heading2,
    color: "var(--text-bright)",
    fontWeight: "700",
    fontSize: "1.52em",
    lineHeight: "1.35",
  },
  {
    tag: tags.heading3,
    color: "var(--text-bright)",
    fontWeight: "600",
    fontSize: "1.32em",
    lineHeight: "1.4",
  },
  {
    tag: tags.heading4,
    color: "var(--text-bright)",
    fontWeight: "600",
    fontSize: "1.18em",
    lineHeight: "1.45",
  },
  {
    tag: tags.heading5,
    color: "var(--text-bright)",
    fontWeight: "600",
    fontSize: "1.08em",
    lineHeight: "1.5",
  },
  {
    tag: tags.heading6,
    color: "var(--text-bright)",
    fontWeight: "600",
    fontSize: "1.00em",
    lineHeight: "1.5",
  },
  {
    tag: tags.strong,
    color: "var(--text-bright)",
    fontWeight: "700",
  },
  {
    tag: tags.emphasis,
    fontStyle: "italic",
  },
  {
    tag: tags.strikethrough,
    textDecoration: "line-through",
    color: "var(--text-secondary)",
  },
  {
    tag: tags.url,
    color: "var(--accent-text)",
    textDecoration: "underline",
  },
  {
    tag: tags.monospace,
    fontFamily: "var(--font-mono)",
    color: "var(--text-bright)",
  },
  {
    tag: tags.quote,
    color: "var(--text-secondary)",
    fontStyle: "italic",
  },
  {
    tag: [tags.processingInstruction, tags.meta, tags.punctuation],
    color: "var(--text-muted)",
  },
  {
    tag: tags.comment,
    color: "var(--syntax-comment)",
    fontStyle: "italic",
  },
  {
    tag: [tags.keyword, tags.operatorKeyword, tags.controlKeyword],
    color: "var(--syntax-keyword)",
    fontWeight: "500",
  },
  {
    tag: [tags.string, tags.special(tags.string)],
    color: "var(--syntax-string)",
  },
  {
    tag: [tags.number, tags.bool, tags.null, tags.atom],
    color: "var(--syntax-number)",
  },
  {
    tag: [tags.operator, tags.compareOperator, tags.logicOperator],
    color: "var(--syntax-operator)",
  },
  {
    tag: [tags.variableName, tags.propertyName, tags.attributeName],
    color: "var(--text-primary)",
  },
  {
    tag: [tags.function(tags.variableName), tags.definition(tags.variableName)],
    color: "var(--syntax-function)",
  },
  {
    tag: [tags.typeName, tags.className, tags.tagName],
    color: "var(--syntax-type)",
  },
]);

export const inktineSyntaxHighlighting: Extension =
  syntaxHighlighting(inktineHighlightStyle);
