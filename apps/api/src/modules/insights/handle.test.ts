import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { handleKey, seatHandles } from "./handle.js";

const key = handleKey("a-test-secret-of-at-least-32-characters");

describe("seatHandles", () => {
  it("gives four characters without look-alikes, whatever the order the seats come in", () => {
    const ids = Array.from({ length: 30 }, () => randomUUID());
    const handles = seatHandles(key, ids);
    for (const handle of handles.values()) expect(handle).toMatch(/^[2-9A-HJKMNP-Z]{4}$/);
    expect(seatHandles(key, [...ids].reverse())).toEqual(handles);
  });

  it("is keyed: another secret gives other handles", () => {
    const ids = Array.from({ length: 10 }, () => randomUUID());
    const other = seatHandles(handleKey("another-secret-of-at-least-32-characters"), ids);
    expect([...seatHandles(key, ids).values()]).not.toEqual([...other.values()]);
  });

  it("is unique among the seats, a collision taking the seat's next candidate", () => {
    // 3000 seats over 31⁴ handles: a few collisions are all but certain, and each resolves.
    const ids = Array.from({ length: 3000 }, (_, i) => `seat-${i}`);
    const handles = seatHandles(key, ids);
    expect(new Set(handles.values()).size).toBe(ids.length);
    // Adding a seat that sorts last never moves anyone else's handle.
    const more = seatHandles(key, [...ids, "zz-last"]);
    for (const id of ids) expect(more.get(id)).toBe(handles.get(id));
  });
});
