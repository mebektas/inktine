type Listener = () => void;

/** Minimal observable state container compatible with `useSyncExternalStore`. */
export class Store<T> {
  private state: T;
  private readonly listeners = new Set<Listener>();

  constructor(initialState: T) {
    this.state = initialState;
  }

  getSnapshot = (): T => this.state;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  protected setState(next: T): void {
    if (Object.is(next, this.state)) {
      return;
    }
    this.state = next;
    for (const listener of [...this.listeners]) {
      listener();
    }
  }
}
