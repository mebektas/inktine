import type { CssSnippet } from "../types/vault";
import type { ScriptionEventBus } from "./eventBus";

const SNIPPET_ATTR = "data-scription-snippet";

/**
 * Pure opt-in filter returning only valid snippets explicitly enabled by the user
 * in deterministic order. Discovered snippets remain off until opted in.
 */
export function selectActiveSnippets(
  snippets: readonly CssSnippet[],
  enabledNames: readonly string[],
  emergencyDisabled: boolean,
): CssSnippet[] {
  if (emergencyDisabled || enabledNames.length === 0) {
    return [];
  }
  const enabled = new Set(enabledNames);
  return snippets.filter(
    (snippet) => snippet.error === null && enabled.has(snippet.name),
  );
}

/**
 * Injects opted-in vault CSS snippets into `document.head` as isolated `<style>`
 * nodes and supports instant emergency disable if user CSS breaks the UI.
 */
export class SnippetManager {
  private emergencyDisabled = false;
  private snippets: CssSnippet[] = [];
  private enabledNames: string[] = [];

  constructor(private readonly eventBus: ScriptionEventBus) {}

  isEmergencyDisabled(): boolean {
    return this.emergencyDisabled;
  }

  apply(snippets: readonly CssSnippet[], enabledNames: readonly string[]): void {
    this.snippets = [...snippets];
    this.enabledNames = [...enabledNames];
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
    this.enabledNames = [];
    this.emergencyDisabled = false;
    this.removeAllStyleNodes();
  }

  private syncDom(): void {
    if (typeof document === "undefined" || !document.head) {
      return;
    }

    const active = selectActiveSnippets(
      this.snippets,
      this.enabledNames,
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
