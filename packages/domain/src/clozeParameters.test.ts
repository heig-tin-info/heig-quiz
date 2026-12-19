import { describe, expect, it } from "vitest";

import { breaksClozeTemplate, clozeShape, clozeTemplateShape } from "./clozeParameters.js";

/** Whether `text`, written by every `[[…]]` of `template` (or the one at `at`), can change its blanks. */
const breaks = (template: string, text: string, at?: string) => {
  const offsets = at === undefined ? [...template.matchAll(/\[\[/g)].map((m) => m.index) : [template.indexOf(at)];
  return breaksClozeTemplate(template)(text, offsets);
};

describe("breaksClozeTemplate (#1174)", () => {
  const outside = "Pick [[w]] then {{#[[n]]}}";

  it("refuses, anywhere, a whole blank and an opening delimiter alone", () => {
    expect(breaks(outside, "{{=a|a|b}}", "[[w]]")).toBe(true);
    expect(breaks(outside, "{{=a|b", "[[w]]")).toBe(true);
  });

  it("refuses, anywhere, a text ending in an odd run of backslashes", () => {
    expect(breaks("[[p]]{{#[[k]]}}", "C:\\", "[[p]]")).toBe(true);
    expect(breaks("[[p]]{{#[[k]]}}", "C:\\\\", "[[p]]")).toBe(false);
  });

  it("keeps, outside a blank, braces the parser reads as text, a closing }} included", () => {
    for (const text of ["{a, b}", "$\\{1, 2\\}$", "\\{{ two braces", "b}} and", "$\\frac{1}{x^{2}}$"]) {
      expect(breaks(outside, text, "[[w]]")).toBe(false);
    }
  });

  it("refuses, inside a blank, a }} that would close it", () => {
    expect(breaks("{{=[[a]]|b}}", "$\\frac{1}{x^{2}}$")).toBe(true);
    expect(breaks("{{=[[a]]|b}}", "$x^{2} }$")).toBe(false);
  });

  it("refuses a text that gives the blank it opens another kind or weight", () => {
    for (const text of ["/a+/", "=a|b", "#3", "2*x", ""]) expect(breaks("{{[[w]]}}", text)).toBe(true);
    expect(breaks("{{[[w]]}}", "x")).toBe(false);
    expect(breaks("{{[[w]]}}", "a|b")).toBe(false);
    // An alternative it opens: a text blank would become a dropdown.
    expect(breaks("{{x|[[a]]}}", "=y")).toBe(true);
    expect(breaks("{{x|[[a]]}}", "y")).toBe(false);
    // After the `=` of a dropdown option, the blank stays a dropdown.
    expect(breaks("{{=[[a]]|b}}", "=c")).toBe(false);
  });

  it("judges each reference by its own blank, and a text written nowhere not at all", () => {
    const template = "[[u]] {{#[[n]]}}";
    expect(breaks(template, "m", "[[u]]")).toBe(false);
    expect(breaks(template, "m", "[[n]]")).toBe(true);
    expect(breaksClozeTemplate(template)("{{x}}", [])).toBe(false);
  });

  it("skips an escaped reference and reads none inside an unterminated {{", () => {
    expect(breaks("\\[[w]] {{[[a]]}}", "#3", "[[a]]")).toBe(true);
    expect(breaks("{{ open [[w]]", "#3", "[[w]]")).toBe(false);
  });
});

describe("clozeShape / clozeTemplateShape (#1174)", () => {
  it("read a template's blanks by kind, each [[…]] as a neutral value, as its instances read theirs", () => {
    const template = "{{#[[t]]:1%}} and {{=[[a]]|b}} [[w]] {{[[x]]}}";
    expect(clozeTemplateShape(template)).toBe("number,select,text/0");
    expect(clozeShape("{{#4.2:1%}} and {{=x|b}} ohm {{17}}")).toBe(clozeTemplateShape(template));
  });

  it("differ when a value escapes, adds or breaks a blank", () => {
    expect(clozeTemplateShape("[[p]]{{#[[k]]}}")).toBe("number/0");
    expect(clozeShape("C:\\{{#42}}")).toBe("/0");
    expect(clozeTemplateShape("{[[a]]=x|y}}")).toBe("/0");
    expect(clozeShape("{{=x|y}}")).toBe("select/0");
    expect(clozeShape("{{{#42}}")).toBe("text/0");
  });
});
