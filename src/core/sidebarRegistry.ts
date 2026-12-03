import type { ComponentType, ReactNode } from "react";

/** Physical position is decided by the layout (e.g. swapped sidebars), not by the view. */
export type SidebarSlot = "left" | "right";

export interface SidebarRenderContext<THost> {
  host: THost;
  slot: SidebarSlot;
}

export interface SidebarViewDescriptor<THost> {
  id: string;
  title: string;
  slot: SidebarSlot;
  order?: number;
  icon?: ComponentType<{ className?: string }>;
  render: (ctx: SidebarRenderContext<THost>) => ReactNode;
}

export class SidebarRegistry<THost> {
  private readonly views = new Map<string, SidebarViewDescriptor<THost>>();

  registerSidebarView(descriptor: SidebarViewDescriptor<THost>): () => void {
    if (this.views.has(descriptor.id)) {
      throw new Error(`Sidebar view "${descriptor.id}" is already registered`);
    }
    this.views.set(descriptor.id, descriptor);
    return () => {
      if (this.views.get(descriptor.id) === descriptor) {
        this.views.delete(descriptor.id);
      }
    };
  }

  getSidebarView(id: string): SidebarViewDescriptor<THost> | undefined {
    return this.views.get(id);
  }

  getSidebarViewsForSlot(slot: SidebarSlot): SidebarViewDescriptor<THost>[] {
    return [...this.views.values()]
      .filter((view) => view.slot === slot)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id));
  }
}
