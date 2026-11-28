import { describe, expect, it } from "vitest";

import { storableText } from "./storableText.js";

describe("storableText", () => {
  it("replaces each NUL by U+FFFD", () => {
    expect(storableText("a\u0000b\u0000\u0000")).toBe("a�b��");
  });

  it("replaces a lone surrogate, high or low, by U+FFFD and keeps a pair", () => {
    expect(storableText("x\ud800y\udc00z")).toBe("x�y�z");
    expect(storableText("\udc00\ud800")).toBe("��");
    expect(storableText("ok \u{1F600} é")).toBe("ok \u{1F600} é");
  });

  it("leaves any other control character alone", () => {
    expect(storableText("a\tb\nc\u0007\u007f")).toBe("a\tb\nc\u0007\u007f");
  });
});
