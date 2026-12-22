import { describe, expect, it, vi } from "vitest";
import { EventBus, type ScriptionEvents } from "../eventBus";

describe("EventBus", () => {
  it("delivers events to subscribers and stops after unsubscribe", () => {
    const bus = new EventBus<ScriptionEvents>();
    const received: string[] = [];

    const off = bus.on("file:deleted", ({ relativePath }) => {
      received.push(relativePath);
    });

    bus.emit("file:deleted", { relativePath: "a.md" });
    off();
    bus.emit("file:deleted", { relativePath: "b.md" });

    expect(received).toEqual(["a.md"]);
    expect(bus.listenerCount("file:deleted")).toBe(0);
  });

  it("invokes once listeners only a single time", () => {
    const bus = new EventBus<ScriptionEvents>();
    const handler = vi.fn();

    bus.once("vault:opened", handler);
    bus.emit("vault:opened", { vault: { name: "notes" } });
    bus.emit("vault:opened", { vault: { name: "notes-2" } });

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({ vault: { name: "notes" } });
    expect(bus.listenerCount("vault:opened")).toBe(0);
  });

  it("supports explicit off and clear", () => {
    const bus = new EventBus<ScriptionEvents>();
    const fnA = vi.fn();
    const fnB = vi.fn();

    bus.on("vault:closed", fnA);
    bus.on("snippets:emergency-disabled", fnB);

    bus.off("vault:closed", fnA);
    bus.emit("vault:closed", {});
    expect(fnA).not.toHaveBeenCalled();

    bus.clear();
    bus.emit("snippets:emergency-disabled", {});
    expect(fnB).not.toHaveBeenCalled();
  });

  it("isolates throwing handlers so subsequent listeners still run", () => {
    const bus = new EventBus<ScriptionEvents>();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const after = vi.fn();

    bus.on("file:saved", () => {
      throw new Error("boom");
    });
    bus.on("file:saved", after);

    bus.emit("file:saved", { relativePath: "a.md", content: "hi" });

    expect(after).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();
  });
});
