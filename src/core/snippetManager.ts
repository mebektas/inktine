import type { CssSnippet } from "../types/vault";
import type { VaultnEventBus } from "./eventBus";

const SNIPPET_ATTR = "data-vaultn-snippet";

/**
 * Pure filter returning only valid, enabled snippets in deterministic order.
 */
export function selectActiveSnippets(
  snippets: readonly CssSnippet[],
  disabledNames: readonly string[],
  emergencyDisabled: boolean,
): CssSnippet[] {
  if (emergencyDisabled) {
    return [];
  }
  const disabled = new Set(disabledNames);
  return snippets.filter(
    (snippet) => snippet.error === null && !disabled.has(snippet.name),
  );
}

/**
 * Injects enabled vault CSS snippets into `document.head` as isolated `<style>`
 * nodes and supports instant emergency disable if user CSS breaks the UI.
 */
export class SnippetManager {
  private emergencyDisabled = false;
  private snippets: CssSnippet[] = [];
  private disabledNames: string[] = [];

  constructor(private readonly eventBus: VaultnEventBus) {}

  isEmergencyDisabled(): boolean {
    return this.emergencyDisabled;
  }

  apply(snippets: readonly CssSnippet[], disabledNames: readonly string[]): void {
    this.snippets = [...snippets];
    this.disabledNames = [...disabledNames];
    this.syncDom();
  }

  emergencyDisable(): void {
    this.emergencyDisabled = true;
    this.removeAllStyleNodes();
    this.eventBus.emit("snippets:emergency-disabled", {});
  }

  resetEmergencyDisable(): void {
    if (!this.emergencyDisabled) {
      return;
    }
    this.emergencyDisabled = false;
    this.syncDom();
  }

  clear(): void {
    this.snippets = [];
    this.disabledNames = [];
    this.emergencyDisabled = false;
    this.removeAllStyleNodes();
  }

  private syncDom(): void {
    if (typeof document === "undefined" || !document.head) {
      return;
    }

    const active = selectActiveSnippets(
      this.snippets,
      this.disabledNames,
      this.emergencyDisabled,
    );

    this.removeAllStyleNodes();

    for (const snippet of active) {
      const styleEl = document.createElement("style");
      styleEl.setAttribute(SNIPPET_ATTR, snippet.name);
      styleEl.textContent = snippet.content;
      document.head.appendChild(styleEl);
    }
  }

  private removeAllStyleNodes(): void {
    if (typeof document === "undefined" || !document.head) {
      return;
    }
    const existing = document.head.querySelectorAll(`style[${SNIPPET_ATTR}]`);
    for (const node of existing) {
      node.remove();
    }
  }
}
