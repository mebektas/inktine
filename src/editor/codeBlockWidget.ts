import { WidgetType } from "@codemirror/view";
import { getActiveLocale, t, type SupportedLocale } from "../i18n";

function createSvgIcon(paths: string[]): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", "13");
  svg.setAttribute("height", "13");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.75");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  return svg;
}

const COPY_PATHS = [
  "M8 4H18A2 2 0 0 1 20 6V16A2 2 0 0 1 18 18H8A2 2 0 0 1 6 16V6A2 2 0 0 1 8 4Z",
  "M16 18V20A2 2 0 0 1 14 22H4A2 2 0 0 1 2 20V10A2 2 0 0 1 4 8H6",
];

const CHECK_PATHS = ["M20 6L9 17L4 12"];

/**
 * Inline right-aligned Copy button placed on the opening fence line of a
 * unified fenced code block so the block renders as a single seamless card.
 */
export class CodeBlockCopyWidget extends WidgetType {
  private readonly locale: SupportedLocale;

  constructor(private readonly codeBody: string) {
    super();
    this.locale = getActiveLocale();
  }

  eq(other: CodeBlockCopyWidget): boolean {
    return other.codeBody === this.codeBody && other.locale === this.locale;
  }

  toDOM(): HTMLElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cm-lp-codeblock-copy";
    btn.title = t("editor.code.copy");
    btn.setAttribute("aria-label", t("editor.code.copy"));

    const renderState = (copied: boolean) => {
      btn.textContent = "";
      btn.appendChild(createSvgIcon(copied ? CHECK_PATHS : COPY_PATHS));
      const label = document.createElement("span");
      label.textContent = copied
        ? t("editor.code.copied")
        : t("editor.code.copy");
      btn.appendChild(label);
      btn.classList.toggle("is-copied", copied);
    };

    renderState(false);

    let resetTimer: number | null = null;
    btn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        void navigator.clipboard
          .writeText(this.codeBody)
          .then(() => {
            renderState(true);
            if (resetTimer !== null) {
              window.clearTimeout(resetTimer);
            }
            resetTimer = window.setTimeout(() => {
              if (btn.isConnected) {
                renderState(false);
              }
              resetTimer = null;
            }, 1500);
          })
          .catch(() => {});
      }
    });

    return btn;
  }

  ignoreEvent(): boolean {
    return true;
  }
}
