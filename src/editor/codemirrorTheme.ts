import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";

export const vaultnEditorTheme: Extension = EditorView.theme({
  "&": {
    height: "100%",
    backgroundColor: "var(--bg-elevated)",
    color: "var(--text-primary)",
    fontFamily: "var(--font-sans)",
    fontSize: "var(--editor-font-size)",
  },
  "&.cm-focused": {
    outline: "none",
  },
  ".cm-scroller": {
    overflow: "auto",
    fontFamily: "inherit",
    lineHeight: "1.7",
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
  /* Blockquote */
  ".cm-lp-quote-line": {
    borderLeft: "3px solid var(--editor-quote-border)",
    backgroundColor: "var(--editor-quote-bg)",
    paddingLeft: "12px",
    paddingRight: "8px",
    color: "var(--text-secondary)",
  },
  /* Fenced code blocks */
  ".cm-lp-codeblock-line": {
    fontFamily: "var(--font-mono)",
    fontSize: "0.92em",
    lineHeight: "1.55",
    backgroundColor: "var(--editor-code-bg)",
    paddingLeft: "14px",
    paddingRight: "14px",
    borderLeft: "1px solid var(--border-subtle)",
    borderRight: "1px solid var(--border-subtle)",
  },
  ".cm-lp-codeblock-first": {
    borderTop: "1px solid var(--border-subtle)",
    borderTopLeftRadius: "var(--radius)",
    borderTopRightRadius: "var(--radius)",
    paddingTop: "8px",
  },
  ".cm-lp-codeblock-last": {
    borderBottom: "1px solid var(--border-subtle)",
    borderBottomLeftRadius: "var(--radius)",
    borderBottomRightRadius: "var(--radius)",
    paddingBottom: "8px",
  },
  ".cm-lp-codeblock-fence": {
    color: "var(--text-muted)",
    fontSize: "0.78em",
    opacity: "0.65",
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
});

const vaultnHighlightStyle = HighlightStyle.define([
  {
    tag: tags.heading1,
    color: "var(--text-bright)",
    fontWeight: "700",
    fontSize: "1.55em",
    lineHeight: "1.35",
  },
  {
    tag: tags.heading2,
    color: "var(--text-bright)",
    fontWeight: "700",
    fontSize: "1.32em",
    lineHeight: "1.4",
  },
  {
    tag: tags.heading3,
    color: "var(--text-bright)",
    fontWeight: "600",
    fontSize: "1.15em",
    lineHeight: "1.45",
  },
  {
    tag: [tags.heading4, tags.heading5, tags.heading6],
    color: "var(--text-bright)",
    fontWeight: "600",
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
    tag: [tags.link, tags.url],
    color: "var(--accent)",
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

export const vaultnSyntaxHighlighting: Extension =
  syntaxHighlighting(vaultnHighlightStyle);
