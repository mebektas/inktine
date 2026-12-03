import type { ComponentType, ReactNode } from "react";

/** Content-agnostic pointer to what a tab or layout leaf displays. */
export interface ViewRef {
  viewType: string;
  resourceId: string;
}

export interface ViewRenderContext<THost> {
  host: THost;
  view: ViewRef;
  tabId: string;
}

export interface ViewDescriptor<THost> {
  type: string;
  title: (resourceId: string) => string;
  icon?: ComponentType<{ className?: string }>;
  /** Allow several tabs for the same `ViewRef`. Defaults to false. */
  allowMultiple?: boolean;
  /** `"file"` views follow file moves/deletes via their `resourceId`. */
  resourceKind?: "none" | "file";
  render: (ctx: ViewRenderContext<THost>) => ReactNode;
}

export class ViewRegistry<THost> {
  private readonly views = new Map<string, ViewDescriptor<THost>>();

  registerView(descriptor: ViewDescriptor<THost>): () => void {
    if (this.views.has(descriptor.type)) {
      throw new Error(`View "${descriptor.type}" is already registered`);
    }
    this.views.set(descriptor.type, descriptor);
    return () => {
      if (this.views.get(descriptor.type) === descriptor) {
        this.views.delete(descriptor.type);
      }
    };
  }

  getView(type: string): ViewDescriptor<THost> | undefined {
    return this.views.get(type);
  }

  listViews(): ViewDescriptor<THost>[] {
    return [...this.views.values()];
  }

  allowsMultiple(type: string): boolean {
    return this.views.get(type)?.allowMultiple ?? false;
  }

  isFileBacked(type: string): boolean {
    return this.views.get(type)?.resourceKind === "file";
  }
}
