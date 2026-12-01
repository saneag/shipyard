import { describe, expect, it } from "vitest";
import { isSameOrigin } from "@/lib/origin";

describe("isSameOrigin", () => {
  it("accepts a matching host", () => {
    expect(isSameOrigin("https://ship.example.com", "ship.example.com")).toBe(true);
  });
  it("rejects a different host, missing values and garbage", () => {
    expect(isSameOrigin("https://evil.com", "ship.example.com")).toBe(false);
    expect(isSameOrigin(null, "ship.example.com")).toBe(false);
    expect(isSameOrigin("https://ship.example.com", null)).toBe(false);
    expect(isSameOrigin("not a url", "ship.example.com")).toBe(false);
  });
});
