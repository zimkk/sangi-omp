import { describe, expect, it } from "bun:test";
import { displayName, initials, readProfile } from "../lib/profile";

describe("local profile", () => {
  it("distinguishes a first launch, a skipped profile and a saved name", () => {
    expect(readProfile(null)).toBe(null);
    expect(readProfile('{"name":""}')).toBe("");
    expect(readProfile('{"name":"  Ada   Lovelace "}')).toBe("Ada Lovelace");
    expect(readProfile("bad")).toBe(null);
    expect(readProfile('{"name":7}')).toBe(null);
  });
  it("accepts one name and uses first and last initials for longer names", () => {
    expect(initials("")).toBe("");
    expect(initials("noor")).toBe("N");
    expect(initials("Ada Byron Lovelace")).toBe("AL");
    expect(initials("山田 花子")).toBe("山花");
    expect(displayName("a".repeat(100)).length).toBe(64);
  });
});
