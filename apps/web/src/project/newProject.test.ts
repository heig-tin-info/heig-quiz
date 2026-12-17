import { describe, expect, it } from "vitest";

import type { ProjectSourceDetail } from "@quiz/contracts";

import { ApiError } from "../api";
import { chosenBranches, emptyDraft, pickSource, projectBody, refusalPlace, type ProjectDraft } from "./newProject";

const DETAIL: ProjectSourceDetail = {
  name: "labo",
  defaultBranch: "main",
  branches: ["main", "solution"],
  branch: "main",
  tree: [],
  truncated: false,
  suggestedProtected: ["criteria.yml"],
  criteria: null,
};
const draft = (over: Partial<ProjectDraft> = {}): ProjectDraft => ({
  ...emptyDraft(),
  name: "Labo",
  sourceRepo: "labo",
  deadlineAt: "2099-06-01T10:00:00.000Z",
  ...over,
});

describe("the new project's body", () => {
  it("is the schema's, defaults filled", () => {
    const { body } = projectBody(draft(), DETAIL);
    expect(body).toMatchObject({ branches: ["main"], protectedFiles: ["criteria.yml"], graceMinutes: 30, gradingMode: "auto" });
  });

  it("grades by criteria when the source holds a criteria.yml, the workflows and the criteria forced, until the teacher picks", () => {
    const graded: ProjectSourceDetail = { ...DETAIL, criteria: { ok: false, errors: [] } };
    expect(projectBody(draft(), graded).body).toMatchObject({
      gradingMode: "criteria",
      protectedFiles: ["criteria.yml", ".github/workflows"],
    });
    expect(projectBody(draft({ gradingMode: "none", protectedFiles: [] }), graded).body).toMatchObject({
      gradingMode: "none",
      protectedFiles: [],
    });
  });

  it("asks for a source, and sends no branches nor protected files without its detail", () => {
    expect(projectBody(draft({ sourceRepo: "" }), DETAIL).missing).toEqual({ source: "project.missing.source" });
    const { body } = projectBody(draft(), undefined);
    expect(body).not.toHaveProperty("branches");
    expect(body?.protectedFiles).toEqual([]);
  });

  it("names every missing field at once, dates included", () => {
    const { missing } = projectBody(draft({ name: " ", sourceRepo: "", deadlineAt: null }), undefined);
    expect(missing).toEqual({
      name: "project.missing.name",
      source: "project.missing.source",
      deadline: "project.missing.deadline",
    });
  });

  it("says a past deadline before sending, never a past start (ADR-127 §10)", () => {
    const now = new Date("2026-12-17T10:00:00.000Z");
    expect(projectBody(draft({ deadlineAt: "2026-12-17T09:55:00.000Z" }), DETAIL, now).missing).toEqual({
      deadline: "project.refusal.deadlinePast",
    });
    expect(projectBody(draft({ deadlineAt: now.toISOString() }), DETAIL, now).missing).toEqual({
      deadline: "project.refusal.deadlinePast",
    });
    const scheduled = draft({ publishMode: "scheduled", startAt: "2026-12-01T08:00:00.000Z", deadlineAt: "2026-12-20T22:55:00.000Z" });
    expect(projectBody(scheduled, DETAIL, now).body).toMatchObject({
      startAt: "2026-12-01T08:00:00.000Z",
      deadlineAt: "2026-12-20T22:55:00.000Z",
    });
  });

  it("says a deadline before the start as an order, not as missing", () => {
    const { missing } = projectBody(
      draft({ publishMode: "scheduled", startAt: "2099-06-10T08:00:00.000Z", deadlineAt: "2099-06-01T10:00:00.000Z" }),
      DETAIL,
    );
    expect(missing).toEqual({ deadline: "project.missing.deadlineOrder" });
  });

  it("refuses a name without a letter and a bad grace", () => {
    const { missing } = projectBody(draft({ name: "--", graceMinutes: "x" }), DETAIL);
    expect(missing).toEqual({
      name: "project.missing.name",
      grace: "project.missing.grace",
    });
  });

  it("drops a chosen branch the source no longer has", () => {
    expect(chosenBranches(draft({ branches: ["gone"] }), DETAIL)).toEqual(["main"]);
    expect(chosenBranches(draft({ branches: ["solution", "gone", "main"] }), DETAIL)).toEqual(["solution", "main"]);
  });

  it("counts a duration in whole days, from 1 to 400", () => {
    expect(projectBody(draft({ deadlineKind: "duration", durationDays: "3" }), DETAIL).body).toMatchObject({
      durationMinutes: 3 * 1440,
    });
    for (const durationDays of ["", "0", "1.5", "401"]) {
      const { missing } = projectBody(draft({ deadlineKind: "duration", durationDays }), DETAIL);
      expect(missing).toEqual({ duration: "project.missing.duration" });
    }
  });
});

describe("picking a source (#821)", () => {
  it("names an unnamed project after the source, and follows the next source picked", () => {
    expect(pickSource(emptyDraft(), "prg1-labo_04")).toEqual({
      sourceRepo: "prg1-labo_04",
      branches: null,
      protectedFiles: null,
      // The grading mode follows the next source's criteria.yml (ADR-119 §9).
      gradingMode: null,
      name: "Prg1 Labo 04",
    });
    expect(pickSource(draft({ name: "Labo", sourceRepo: "labo" }), "labo-2")).toMatchObject({ name: "Labo 2" });
    expect(pickSource(draft({ name: "Labo 2", sourceRepo: "labo-2" }), "")).toMatchObject({ name: "" });
  });

  it("never overwrites a name the teacher typed", () => {
    expect(pickSource(draft({ name: "Arbres binaires", sourceRepo: "labo" }), "labo-2")).not.toHaveProperty("name");
  });
});

describe("where a refusal is said", () => {
  const refused = (status: number, body: unknown) => refusalPlace(new ApiError(status, body));

  it("places each code", () => {
    expect(refused(409, { error: "not_connected", message: "" })).toEqual({ at: "page", code: "not_connected" });
    expect(refused(422, { error: "source_not_found", message: "", branches: ["x"] })).toMatchObject({
      at: "field",
      field: "source",
      branches: ["x"],
    });
    expect(refused(422, { error: "deadline_past", message: "" })).toMatchObject({ field: "deadline" });
    expect(refused(422, { error: "start_past", message: "" })).toMatchObject({
      at: "field",
      field: "start",
      message: "project.refusal.startPast",
    });
    expect(refused(409, { error: "duplicate_slug", message: "" })).toMatchObject({ field: "name" });
    expect(refused(502, { error: "distribution_failed", message: "" })).toMatchObject({ at: "form" });
  });

  it("leaves anything else to the ordinary failure", () => {
    expect(refused(500, { message: "boom" })).toBeNull();
    expect(refused(409, { error: "not_draft", message: "" })).toBeNull();
    expect(refusalPlace(new Error("network"))).toBeNull();
  });
});
