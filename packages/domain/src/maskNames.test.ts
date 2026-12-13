import { describe, expect, it } from "vitest";

import { MASK, maskNames, projectMaskTerms, STAFF_MASK } from "./maskNames.js";

const alice = { givenName: "Alice", familyName: "Müller", email: "alice.muller@heig-vd.ch" };
const jp = { givenName: "Jean-Pierre", familyName: "Le Gall", email: "jp@example.ch" };

describe("maskNames", () => {
  it("masks a name wherever it is typed, ignoring case and accents", () => {
    expect(maskNames("Réponse d'alice MULLER : la pile.", [alice])).toBe(`Réponse d'${MASK} ${MASK} : la pile.`);
    expect(maskNames("Signé Müller", [alice])).toBe(`Signé ${MASK}`);
  });

  it("masks an e-mail address before its parts, so no piece of it is left", () => {
    expect(maskNames("contact: Alice.Muller@heig-vd.ch", [alice])).toBe(`contact: ${MASK}`);
  });

  it("masks whole words only", () => {
    expect(maskNames("Alicette et Mullerin", [alice])).toBe("Alicette et Mullerin");
  });

  it("masks a compound name whole, but not one of its short parts alone", () => {
    expect(maskNames("Jean-Pierre Le Gall a écrit le code", [jp])).toBe(`${MASK}-${MASK} ${MASK} ${MASK} a écrit le code`);
    expect(maskNames("Le Gall seul, et le code", [jp])).toBe(`${MASK} ${MASK} seul, et le code`);
  });

  it("masks a whole name of short parts, in either order, though neither part alone", () => {
    const wu = { givenName: "Li", familyName: "Wu", email: "" };
    expect(maskNames("Je suis Li Wu, ou WU-Li, ou wu li.", [wu])).toBe(
      `Je suis ${MASK} ${MASK}, ou ${MASK}-${MASK}, ou ${MASK} ${MASK}.`,
    );
    expect(maskNames("Li seul, et Wu seul.", [wu])).toBe("Li seul, et Wu seul.");
    // Two words of one name, not across a sentence.
    expect(maskNames("Wu. Li", [wu])).toBe("Wu. Li");
  });

  it("masks a name that is also a word: a lost word costs less than a leaked name", () => {
    const pascal = { givenName: "Pascal", familyName: "Roy", email: "" };
    expect(maskNames("En Pascal, une boucle", [pascal])).toBe(`En ${MASK}, une boucle`);
  });

  it("leaves a text alone when nobody is given", () => {
    expect(maskNames("Alice", [])).toBe("Alice");
  });

  it("masks a person known by one name only", () => {
    expect(maskNames("Signé Prince", [{ givenName: "Prince", familyName: "", email: "" }])).toBe(`Signé ${MASK}`);
  });
});

describe("maskNames with the course's staff (ADR-153 §22)", () => {
  const teacher = { givenName: "Hélène", familyName: "Favre", email: "helene.favre@heig-vd.ch" };

  it("masks the staff with a token of their own, beside the students'", () => {
    expect(maskNames("Mme Favre a aidé Alice; écrire à helene.favre@heig-vd.ch", [alice], { staff: [teacher] })).toBe(
      `Mme ${STAFF_MASK} a aidé ${MASK}; écrire à ${STAFF_MASK}`,
    );
    expect(maskNames("Hélène FAVRE et Alice Müller", [alice], { staff: [teacher] })).toBe(`${STAFF_MASK} ${STAFF_MASK} et ${MASK} ${MASK}`);
  });

  it("masks a word that names both a student and a member of the staff as a student's", () => {
    const namesake = { givenName: "Alice", familyName: "Favre", email: "" };
    expect(maskNames("Favre", [namesake], { staff: [teacher] })).toBe(MASK);
    expect(maskNames("Alice Favre", [namesake], { staff: [teacher] })).toBe(`${MASK} ${MASK}`);
  });

  it("never masks a mask again: a person named Staff or Student leaves an address's mask whole", () => {
    const seat = { givenName: "Staff", familyName: "Owner", email: "owner@heig-vd.ch" };
    const pupil = { givenName: "Student", familyName: "Zed", email: "zed@heig-vd.ch" };
    expect(maskNames("écrire à owner@heig-vd.ch ou zed@heig-vd.ch, Staff Owner", [pupil], { staff: [seat] })).toBe(
      `écrire à ${STAFF_MASK} ou ${MASK}, ${STAFF_MASK} ${STAFF_MASK}`,
    );
  });

  it("changes nothing for a caller that gives no staff", () => {
    expect(maskNames("Favre et Alice", [alice])).toBe(`Favre et ${MASK}`);
    expect(maskNames("Favre et Alice", [alice], {})).toBe(`Favre et ${MASK}`);
  });
});

describe("projectMaskTerms (ADR-106 §4)", () => {
  const alice = { givenName: "Alice", familyName: "Martin", email: "alice.martin@heig-vd.ch", login: "amartin42" };
  const bob = { givenName: "Bob", familyName: "Durand", email: "bob@x.ch", login: null };

  it("masks the roster's and the members' names, e-mails and logins, and the repository's name", () => {
    const { people, handles } = projectMaskTerms([bob, alice], ["heigvd-prog", "labo-00-amartin42"]);
    const text = "Author: Alice Martin <alice.martin@heig-vd.ch>, github.com/heigvd-prog/labo-00-amartin42, @AMARTIN42; Bob";
    const masked = maskNames(text, people, { handles });
    for (const leak of ["Alice", "Martin", "alice.martin", "amartin42", "AMARTIN42", "labo-00", "heigvd", "Bob"]) expect(masked).not.toContain(leak);
  });

  it("masks a login whole, where no letter or digit touches it, and never a one-letter one", () => {
    const { people, handles } = projectMaskTerms([{ ...bob, login: "jd" }, { ...bob, login: "x" }], []);
    expect(maskNames("jd-labo jdx xjd x = 1", people, { handles })).toBe(`${MASK}-labo jdx xjd x = 1`);
  });
  it("masks a staff member's handle as [staff], a student's as [student]", () => {
    const text = "Pushed by tvuilleu-dev, reviewed with jdoe42.";
    expect(maskNames(text, [], { handles: ["jdoe42"], staffHandles: ["tvuilleu-dev"] })).toBe("Pushed by [staff], reviewed with [student].");
  });
});
