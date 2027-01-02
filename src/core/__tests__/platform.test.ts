import { describe, expect, it } from "vitest";
import { resolveWindowsCornerMode } from "../../lib/platform";

describe("platform window corner detection", () => {
  it("uses square corners on Windows 10 and earlier platformVersion values", () => {
    expect(resolveWindowsCornerMode("10.0.0")).toBe("square");
    expect(resolveWindowsCornerMode("1.0.0")).toBe("square");
    expect(resolveWindowsCornerMode("12.9.0")).toBe("square");
    expect(resolveWindowsCornerMode("0.1.0")).toBe("square");
    expect(resolveWindowsCornerMode("")).toBe("square");
    expect(resolveWindowsCornerMode(null)).toBe("square");
    expect(resolveWindowsCornerMode(undefined)).toBe("square");
  });

  it("uses rounded corners on Windows 11 and later platformVersion values", () => {
    expect(resolveWindowsCornerMode("13.0.0")).toBe("rounded");
    expect(resolveWindowsCornerMode("15.0.0")).toBe("rounded");
    expect(resolveWindowsCornerMode("19.0.0")).toBe("rounded");
  });
});
