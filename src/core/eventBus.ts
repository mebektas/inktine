import type {
  AppSettings,
  TreeNode,
  VaultBookmarks,
  VaultInfo,
  VaultSettings,
  VaultTheme,
} from "../types/vault";

export interface ScriptionEvents {
  "vault:opened": { vault: VaultInfo };
  "vault:closed": Record<string, never>;
  "tree:refreshed": { tree: TreeNode[] };
  "file:created": { node: TreeNode };
  "file:saved": { relativePath: string; content: string };
  "file:moved": { fromPath: string; toPath: string };
  "file:deleted": { relativePath: string };
  "bookmarks:changed": { bookmarks: VaultBookmarks };
  "settings:app-changed": { settings: AppSettings };
  "settings:vault-changed": { settings: VaultSettings };
  "theme:changed": { theme: VaultTheme };
  "snippets:emergency-disabled": Record<string, never>;
}

export type EventHandler<P> = (payload: P) => void;

interface Subscription<P> {
  handler: EventHandler<P>;
  once: boolean;
}

type SubscriptionMap<E> = { [K in keyof E]?: Subscription<E[K]>[] };

/** Typed synchronous pub/sub. A throwing handler does not stop the others. */
export class EventBus<Events extends object> {
  private subscriptions: SubscriptionMap<Events> = {};

  on<K extends keyof Events>(event: K, handler: EventHandler<Events[K]>): () => void {
    return this.add(event, handler, false);
  }

  once<K extends keyof Events>(event: K, handler: EventHandler<Events[K]>): () => void {
    return this.add(event, handler, true);
  }

  off<K extends keyof Events>(event: K, handler: EventHandler<Events[K]>): void {
    const subs = this.subscriptions[event];
    if (!subs) {
      return;
    }
    this.subscriptions[event] = subs.filter((sub) => sub.handler !== handler);
  }

  emit<K extends keyof Events>(event: K, payload: Events[K]): void {
    const subs = this.subscriptions[event];
    if (!subs || subs.length === 0) {
      return;
    }
    this.subscriptions[event] = subs.filter((sub) => !sub.once);
    for (const sub of subs) {
      try {
        sub.handler(payload);
      } catch (err) {
        console.error(`[eventBus] handler for "${String(event)}" failed`, err);
      }
    }
  }

  listenerCount<K extends keyof Events>(event: K): number {
    return this.subscriptions[event]?.length ?? 0;
  }

  clear(): void {
    this.subscriptions = {};
  }

  private add<K extends keyof Events>(
    event: K,
    handler: EventHandler<Events[K]>,
    once: boolean,
  ): () => void {
    const subs = this.subscriptions[event] ?? [];
    this.subscriptions[event] = [...subs, { handler, once }];
    return () => this.off(event, handler);
  }
}

export type ScriptionEventBus = EventBus<ScriptionEvents>;
