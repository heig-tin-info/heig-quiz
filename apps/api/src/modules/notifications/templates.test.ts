import { describe, expect, it } from "vitest";

import type { NotificationPayload } from "@quiz/contracts";
import { escapeHtml } from "@quiz/docrender/highlight";
import { FALLBACK_LOCALE, LOCALES } from "@quiz/domain";

import {
  activityParameters,
  mailLocale,
  notificationPath,
  renderNotification,
  renderTestMail,
  serverText,
  type OutboundPayload,
} from "./templates.js";

const POOL = "11111111-1111-4111-8111-111111111111";
const EVAL = "22222222-2222-4222-8222-222222222222";
const ATTEMPT = "33333333-3333-4333-8333-333333333333";
const CLASSROOM = "44444444-4444-4444-8444-444444444444";
const PROJECT = "55555555-5555-4555-8555-555555555555";
const project = { projectId: PROJECT, projectTitle: "Lab 1 — pointers" };

const shared: NotificationPayload = {
  kind: "pool_shared",
  poolId: POOL,
  poolName: "Programmation C",
  role: "contributor",
  byName: "Ada Lovelace",
};
const released: NotificationPayload = {
  kind: "results_released",
  evaluationId: EVAL,
  evaluationTitle: "Test 0 — bases du C",
  attemptId: ATTEMPT,
};

describe("renderNotification", () => {
  it("speaks the recipient's language, in every part of the message", () => {
    const en = renderNotification(released, "en", "https://quiz.test");
    expect(en.subject).toBe("Results available: Test 0 — bases du C");
    expect(en.text).toContain("See my results: https://quiz.test/attempts/" + ATTEMPT + "/feedback");
    expect(en.text).toContain("https://quiz.test/settings");

    const fr = renderNotification(released, "fr", "https://quiz.test");
    expect(fr.subject).toBe("Résultats disponibles : Test 0 — bases du C");
    expect(fr.html).toContain("Voir mes résultats");
    expect(fr.html).toContain("Réglages des notifications");
    expect(fr.preview).toBe("Les résultats de « Test 0 — bases du C » sont disponibles.");

    const role = renderNotification(shared, "fr", "https://quiz.test");
    expect(role.text).toContain("avec vous comme contributeur");
    expect(role.text).toContain("https://quiz.test/pools/" + POOL);

    // German, a translated language (ADR-140): a German account gets German mail.
    const de = renderNotification(released, "de", "https://quiz.test");
    expect(de.subject).toBe("Ergebnisse verfügbar: Test 0 — bases du C");
    expect(de.html).toContain("Meine Ergebnisse ansehen");
    expect(de.html).toContain("Benachrichtigungseinstellungen");
    expect(de.preview).toBe("Die Ergebnisse von «Test 0 — bases du C» sind verfügbar.");
    expect(renderNotification(shared, "de", "https://quiz.test").text).toContain("mit Ihnen geteilt (Rolle: Mitarbeit)");
  });

  it("covers every kind in every language", () => {
    const ownership: NotificationPayload = {
      kind: "pool_ownership",
      poolId: POOL,
      poolName: "Électronique",
      fromName: "Grace Hopper",
    };
    const joined: NotificationPayload = {
      kind: "student_joined",
      classroomId: CLASSROOM,
      classroomName: "PRG1-2026",
      count: 3,
    };
    const conflict: NotificationPayload = { ...joined, kind: "roster_conflict", count: 1 };
    const ready: NotificationPayload = {
      kind: "grading_ready",
      evaluationId: EVAL,
      evaluationTitle: "Test 0",
      count: 4,
    };
    const added: NotificationPayload = {
      kind: "pool_question_added",
      poolId: POOL,
      poolName: "Programmation C",
      count: 2,
    };
    for (const payload of [
      shared,
      released,
      ownership,
      joined,
      conflict,
      { ...joined, count: 1 },
      ready,
      { ...ready, count: 1 },
      added,
      { ...added, count: 1 },
      { kind: "activity_scheduled", classroomId: CLASSROOM, classroomName: "PRG1-2026", count: 16 },
      { kind: "activity_scheduled", classroomId: CLASSROOM, classroomName: "PRG1-2026", count: 1 },
      { kind: "activity_available", activityKind: "evaluation", activityId: EVAL, activityTitle: "Série 3" },
      { kind: "deadline_approaching", evaluationId: EVAL, evaluationTitle: "Série 4" },
      { kind: "activity_available", activityKind: "survey", activityId: EVAL, activityTitle: "Mi-semestre" },
      { kind: "survey_reminder", surveyId: EVAL, surveyTitle: "Mi-semestre" },
      { kind: "project_scheduled", ...project, startAt: "2026-11-06T15:30:00.000Z" },
      { kind: "project_scheduled", ...project, startAt: "2026-11-06T15:30:00.000Z", githubLinked: false },
      { kind: "project_published", ...project },
      { kind: "project_published", ...project, githubLinked: false },
      { kind: "project_deadline_reminder", ...project },
      { kind: "project_repo_invited", ...project },
      { kind: "project_grade_final", ...project },
      { kind: "project_deadline_applied", ...project, count: 12 },
      { kind: "project_deadline_applied", ...project, count: 1 },
      { kind: "project_provision_failed", ...project, count: 2, reason: "github_error" },
      { kind: "project_provision_failed", ...project, count: 1, reason: "repo_name_taken" },
      { kind: "github_org_lost", classroomId: CLASSROOM, classroomName: "PRG1-2026", orgLogin: "heig-prg1" },
    ] satisfies NotificationPayload[]) {
      for (const locale of LOCALES) {
        const out = renderNotification(payload, locale, "https://quiz.test");
        for (const part of [out.subject, out.text, out.html, out.preview]) {
          expect(part).not.toMatch(/\{\w+\}/);
          expect(part.length).toBeGreaterThan(10);
        }
      }
    }
  });

  it("says when a scheduled project opens, in the school's time and digits only (ADR-127)", () => {
    const scheduled = { kind: "project_scheduled", ...project, startAt: "2026-11-06T15:30:00.000Z" } as const;
    const url = "https://quiz.test";
    expect(renderNotification(scheduled, "fr", url).text).toContain("ouvre le 06.11.2026 16:30.");
    expect(renderNotification(scheduled, "en", url).text).toContain("opens on 06/11/2026, 16:30.");
    expect(renderNotification(scheduled, "de", url).text).toContain("beginnt am 06.11.2026, 16:30.");
    expect(renderNotification(scheduled, "it", url).text).toContain("si apre il 06.11.2026, 16:30.");
    expect(renderNotification({ ...scheduled, githubLinked: false }, "fr", url).text).toContain("Liez votre compte GitHub");
    expect(notificationPath(scheduled)).toBe(`/projects/${PROJECT}`);
  });

  it("gives a project published to an unlinked student the sentence that asks to link GitHub", () => {
    const linked = { kind: "project_published", ...project } as const;
    const unlinked = { ...linked, githubLinked: false } as const;
    const url = "https://quiz.test";
    expect(renderNotification(linked, "en", url).text).toContain("Accept it to get your repository.");
    expect(renderNotification(unlinked, "en", url).text).toContain("Link your GitHub account, then accept it");
    expect(renderNotification(unlinked, "en", url).preview).toContain("Link your GitHub account");
    expect(renderNotification(linked, "fr", url).text).toContain("Acceptez-le pour obtenir votre dépôt.");
    expect(renderNotification(unlinked, "fr", url).text).toContain("Liez votre compte GitHub, puis acceptez-le");
    expect(renderNotification(unlinked, "fr", url).subject).toBe(renderNotification(linked, "fr", url).subject);
  });

  it("counts a folded kind, with a singular sentence of its own, and names no student", () => {
    const joined = { kind: "student_joined", classroomId: CLASSROOM, classroomName: "PRG1-2026" } as const;
    expect(renderNotification({ ...joined, count: 3 }, "en", "https://quiz.test").subject).toBe(
      "3 students joined PRG1-2026",
    );
    expect(renderNotification({ ...joined, count: 1 }, "fr", "https://quiz.test").subject).toBe(
      "Un étudiant a rejoint PRG1-2026",
    );
    expect(renderNotification({ ...joined, count: 1 }, "de", "https://quiz.test").subject).toBe(
      "Eine Person ist PRG1-2026 beigetreten",
    );
    const conflict = renderNotification(
      { ...joined, kind: "roster_conflict", count: 2 },
      "fr",
      "https://quiz.test",
    );
    expect(conflict.subject).toBe("2 entrées de la liste de PRG1-2026 demandent votre décision");
    expect(conflict.text).toContain(`https://quiz.test/classrooms/${CLASSROOM}?tab=roster`);
    expect(conflict.topic).toBe("PRG1-2026");
  });

  it("escapes every user-provided value in the HTML parts", () => {
    const hostile: NotificationPayload = {
      ...shared,
      poolName: `<script>alert("x")</script>`,
      byName: `Eve " onmouseover='y'`,
    };
    const out = renderNotification(hostile, "en", "https://quiz.test");
    expect(out.html).not.toContain("<script>");
    expect(out.html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(out.html).toContain("Eve &quot; onmouseover=&#39;y&#39;");
    // The plain-text parts are text: they carry the name as typed (Teams
    // renders a preview as text).
    expect(out.text).toContain(`<script>alert("x")</script>`);
    expect(out.preview).toContain(`<script>alert("x")</script>`);
  });

  it("keeps the subject on one line", () => {
    const out = renderNotification(
      { ...released, evaluationTitle: "Line one\r\nBcc: someone@evil.test" },
      "en",
      "https://quiz.test",
    );
    expect(out.subject).not.toMatch(/[\r\n]/);
    expect(out.subject).toBe("Results available: Line one Bcc: someone@evil.test");
    expect(out.preview).not.toMatch(/[\r\n]/);
  });

  it("carries ids and a title, never a grade", () => {
    const out = renderNotification(released, "en", "https://quiz.test");
    expect(JSON.stringify(out)).not.toMatch(/grade|points/i);
  });
});

describe("helpers", () => {
  it("falls back to English for an unset or unknown locale", () => {
    expect(mailLocale("fr")).toBe("fr");
    expect(mailLocale("en")).toBe("en");
    expect(mailLocale("de")).toBe("de");
    expect(mailLocale(null)).toBe("en");
    expect(mailLocale("xx")).toBe("en");
  });

  it("opens the same page as the bell", () => {
    expect(notificationPath(shared)).toBe(`/pools/${POOL}`);
    expect(notificationPath(released)).toBe(`/attempts/${ATTEMPT}/feedback`);
  });

  it("escapes the five characters", () => {
    expect(escapeHtml(`&<>"'`)).toBe("&amp;&lt;&gt;&quot;&#39;");
  });
});

/*
 * The counted kinds of #198 (steps 5 and 6): where each one sends, its
 * subject for several in English, and its singular sentence in French.
 */
describe("the counted kinds of #198", () => {
  it.each([
    {
      payload: { kind: "grading_ready", evaluationId: EVAL, evaluationTitle: "Test 0" },
      path: `/evaluations/${EVAL}/grading`,
      several: [3, "3 proposals to validate: Test 0"],
      one: "Une proposition à valider : Test 0",
    },
    {
      payload: { kind: "pool_question_added", poolId: POOL, poolName: "PRG" },
      path: `/pools/${POOL}`,
      several: [5, "5 questions published in PRG"],
      one: "Une question publiée dans PRG",
    },
    {
      payload: { kind: "activity_scheduled", classroomId: CLASSROOM, classroomName: "PRG1-2026" },
      path: "/",
      several: [16, "16 exercises scheduled in PRG1-2026"],
      one: "Un exercice planifié dans PRG1-2026",
    },
  ] as const)("sends $payload.kind to its page, counted", ({ payload, path, several: [count, subject], one }) => {
    const of = (n: number) => ({ ...payload, count: n }) as OutboundPayload;
    expect(notificationPath(of(count))).toBe(path);
    expect(renderNotification(of(count), "en", "https://quiz.test").subject).toBe(subject);
    expect(renderNotification(of(1), "fr", "https://quiz.test").subject).toBe(one);
  });
});

describe("activity_available (#198 step 6)", () => {
  it("sends activity_available to the page that lets the student in", () => {
    const available = { kind: "activity_available", activityKind: "evaluation", activityId: EVAL, activityTitle: "Série 3" } as const;
    expect(notificationPath(available)).toBe(`/take/${EVAL}`);
    const out = renderNotification(available, "fr", "https://quiz.test");
    expect(out.subject).toBe("Exercice ouvert : Série 3");
    expect(out.text).toContain(`https://quiz.test/take/${EVAL}`);
    // The kind-neutral payload keeps the Teams template parameter the
    // installed app declares (ADR-030, addendum 2026-09-30).
    expect(out.topic).toBe("Série 3");
    expect(activityParameters(available)).toEqual({ evaluationTitle: "Série 3" });
  });
});

describe("a survey's opening and reminder (ADR-153 §23)", () => {
  it("word a questionnaire, never an exercise, and open the student's survey page, in the bell and the e-mail", () => {
    const opened = { kind: "activity_available", activityKind: "survey", activityId: EVAL, activityTitle: "Mi-semestre" } as const;
    const reminder = { kind: "survey_reminder", surveyId: EVAL, surveyTitle: "Mi-semestre" } as const;
    expect(notificationPath(opened)).toBe(`/surveys/${EVAL}`);
    expect(notificationPath(reminder)).toBe(`/surveys/${EVAL}`);
    const fr = renderNotification(opened, "fr", "https://quiz.test");
    expect(fr.subject).toBe("Questionnaire ouvert : Mi-semestre");
    expect(fr.text).toContain("Ouvrir le questionnaire");
    expect(fr.text).toContain(`https://quiz.test/surveys/${EVAL}`);
    expect(fr.text).not.toMatch(/exercice|sondage/i);
    const en = renderNotification(reminder, "en", "https://quiz.test");
    expect(en.subject).toBe("Closes within 24 hours: Mi-semestre");
    expect(en.text).toContain("you have not sent your answers");
    expect(en.text).toContain(`https://quiz.test/surveys/${EVAL}`);
    expect(en.html).toContain(`href="https://quiz.test/surveys/${EVAL}"`);
    for (const locale of LOCALES) expect(renderNotification(reminder, locale, "https://quiz.test").text).not.toMatch(/sondage|Umfrage|sondaggio/i);
  });
});

describe("an AI assistant's write on a survey (ADR-153 §25, amended)", () => {
  const write = (change: "scheduled" | "changed") =>
    ({ kind: "survey_changed_by_assistant", surveyId: EVAL, surveyTitle: "Mi-semestre", change, opensAt: "2026-12-15T07:00:00.000Z" }) as const;

  it("says which write it was and when it opens, that it can still change, and opens the survey's page", () => {
    expect(notificationPath(write("scheduled"))).toBe(`/surveys/${EVAL}`);
    const scheduled = renderNotification(write("scheduled"), "fr", "https://quiz.test");
    expect(scheduled.subject).toBe("Planifié par un assistant IA : Mi-semestre");
    expect(scheduled.text).toContain("Il s'ouvre le 15.12.2026");
    expect(scheduled.text).toContain("modifier ou le supprimer");
    expect(scheduled.text).toContain(`https://quiz.test/surveys/${EVAL}`);
    const changed = renderNotification(write("changed"), "fr", "https://quiz.test");
    expect(changed.subject).toBe("Modifié par un assistant IA : Mi-semestre");
    expect(changed.text).toContain("a modifié le questionnaire");
    for (const mail of [scheduled, changed]) expect(mail.text).not.toMatch(/sondage/i);
    expect(renderNotification(write("changed"), "en", "https://quiz.test").subject).toBe("Changed by an AI assistant: Mi-semestre");
    expect(renderNotification(write("scheduled"), "en", "https://quiz.test").html).toContain(`href="https://quiz.test/surveys/${EVAL}"`);
  });
});

describe("deadline_approaching (#198 step 7)", () => {
  it("sends the reminder to the attempt, with no date to render", () => {
    const reminder = { kind: "deadline_approaching", evaluationId: EVAL, evaluationTitle: "Série 4" } as const;
    expect(notificationPath(reminder)).toBe(`/take/${EVAL}`);
    expect(renderNotification(reminder, "en", "https://quiz.test").subject).toBe(
      "Closes within 24 hours: Série 4",
    );
    const out = renderNotification(reminder, "fr", "https://quiz.test");
    expect(out.subject).toBe("Se termine dans les 24 heures : Série 4");
    expect(out.text).toContain("moins de 24 heures");
    expect(out.text).toContain(`https://quiz.test/take/${EVAL}`);
  });
});

describe("the project kinds (F-NOTIF-13, M3-09b)", () => {
  it("open the project, and the classroom's Settings for a lost organization", () => {
    for (const kind of [
      "project_published",
      "project_deadline_reminder",
      "project_repo_invited",
      "project_grade_final",
    ] as const) {
      expect(notificationPath({ kind, ...project })).toBe(`/projects/${PROJECT}`);
    }
    expect(notificationPath({ kind: "project_deadline_applied", ...project, count: 3 })).toBe(`/projects/${PROJECT}`);
    expect(notificationPath({ kind: "project_provision_failed", ...project, count: 1, reason: "github_error" })).toBe(`/projects/${PROJECT}`);
    expect(
      notificationPath({ kind: "github_org_lost", classroomId: CLASSROOM, classroomName: "PRG1-2026", orgLogin: "heig-prg1" }),
    ).toBe(`/classrooms/${CLASSROOM}/settings`);
  });

  it("names the cause of a failed provisioning, in the recipient's language, with a singular of its own", () => {
    const taken = { kind: "project_provision_failed", ...project, count: 1, reason: "repo_name_taken" } as const;
    const en = renderNotification(taken, "en", "https://quiz.test");
    expect(en.subject).toBe("A repository could not be created: Lab 1 — pointers");
    expect(en.text).toContain("a repository of that name exists already");
    const fr = renderNotification({ ...taken, count: 3, reason: "github_error" }, "fr", "https://quiz.test");
    expect(fr.subject).toBe("3 dépôts n'ont pas pu être créés : Lab 1 — pointers");
    expect(fr.preview).toContain("Dernière cause : GitHub a échoué ou refusé");
    expect(fr.topic).toBe("Lab 1 — pointers");
  });

  it("tells a student the scores are out, and says nothing of the score", () => {
    const out = renderNotification({ kind: "project_grade_final", ...project }, "en", "https://quiz.test");
    expect(out.subject).toBe("Scores released: Lab 1 — pointers");
    expect(out.text).toContain(`https://quiz.test/projects/${PROJECT}`);
    expect(out.text).not.toMatch(/\d+\s*\/\s*\d+/);
    const lost = renderNotification(
      { kind: "github_org_lost", classroomId: CLASSROOM, classroomName: "PRG1-2026", orgLogin: "heig-prg1" },
      "fr",
      "https://quiz.test",
    );
    expect(lost.subject).toBe("Organisation GitHub perdue : PRG1-2026");
    expect(lost.text).toContain("heig-prg1");
    expect(lost.topic).toBe("PRG1-2026");
  });
});

describe("system_alert (ADR-055 §5)", () => {
  const failing: NotificationPayload = { kind: "system_alert", state: "failing", checks: ["disk", "runner"] };

  it("names the platform and the checks, and links to the System status for the rest", () => {
    const en = renderNotification(failing, "en", "https://quiz.heig-vd.ch");
    expect(en.subject).toBe("quiz.heig-vd.ch: health checks failing");
    expect(en.text).toContain("Health checks of quiz.heig-vd.ch failed on two runs in a row: Disk space, Code runner.");
    expect(en.text).toContain("Open the system status: https://quiz.heig-vd.ch/admin?tab=system");
    expect(notificationPath(failing)).toBe("/admin?tab=system");

    const fr = renderNotification(failing, "fr", "https://quiz.heig-vd.ch");
    expect(fr.subject).toBe("quiz.heig-vd.ch : contrôles de santé en échec");
    expect(fr.text).toContain("Espace disque, Exécuteur de code");
    expect(fr.text).toContain("Ouvrir l'état du système");

    const de = renderNotification(failing, "de", "https://quiz.heig-vd.ch");
    expect(de.subject).toBe("quiz.heig-vd.ch: Systemchecks schlagen fehl");
    expect(de.text).toContain("Speicherplatz, Code-Runner");
  });

  it("has a sentence per state, in every language", () => {
    for (const state of ["failing", "still_failing", "recovered"] as const) {
      for (const locale of LOCALES) {
        const out = renderNotification({ kind: "system_alert", state, checks: ["backup"] }, locale, "https://quiz.test");
        for (const part of [out.subject, out.text, out.html]) expect(part).not.toMatch(/\{\w+\}/);
      }
    }
  });
});

describe("account_dormant (ADR-117 §4)", () => {
  it("says two years, how to keep the account, and what anonymization takes; links to the data first, then the sign-in", () => {
    const en = renderNotification({ kind: "account_dormant", state: "notice" }, "en", "https://quiz.test");
    expect(en.subject).toBe("Your HEIG Quiz account has not been used for two years");
    expect(en.text).toContain("Sign in within a year to keep your account.");
    expect(en.text).toContain("your name, addresses, picture and links leave it, and your results stay without your name");
    expect(en.text.indexOf("Download my data: https://quiz.test/settings")).toBeLessThan(en.text.indexOf("Sign in: https://quiz.test/"));
    expect(en.html).toContain('href="https://quiz.test/settings"');
    expect(en.html).toMatch(/href="https:\/\/quiz\.test\/"[^>]*>Sign in<\/a>/);
    const reminder = renderNotification({ kind: "account_dormant", state: "reminder" }, "en", "https://quiz.test");
    expect(reminder.subject).toBe("Your HEIG Quiz account will be anonymized in three months");
    expect(reminder.text).toContain("Sign in within three months");
    const fr = renderNotification({ kind: "account_dormant", state: "reminder" }, "fr", "https://quiz.test");
    expect(fr.subject).toBe("Votre compte HEIG Quiz sera anonymisé dans trois mois");
    expect(fr.text).toContain("Connectez-vous d'ici trois mois");
    expect(fr.text).toContain("Télécharger mes données: https://quiz.test/settings");
    const de = renderNotification({ kind: "account_dormant", state: "notice" }, "de", "https://quiz.test");
    expect(de.subject).toBe("Ihr Konto bei HEIG Quiz wurde seit zwei Jahren nicht benutzt");
    expect(de.text).toContain("Sonst wird es anonymisiert");
  });

  it("never says deleted, and points at no notification settings: nobody can turn it off", () => {
    for (const state of ["notice", "reminder"] as const) {
      for (const locale of LOCALES) {
        const out = renderNotification({ kind: "account_dormant", state }, locale, "https://quiz.test");
        for (const part of [out.subject, out.text, out.html]) {
          expect(part).not.toMatch(/\{\w+\}/);
          expect(part).not.toMatch(/delet|supprim|lösch|elimin/i);
        }
        expect(out.text).not.toContain("--");
        expect(out.html).not.toMatch(/notification settings|Réglages des notifications|Benachrichtigungseinstellungen|Impostazioni delle notifiche/i);
      }
    }
  });
});

describe("the test e-mail (ADR-055 §6)", () => {
  it("names the platform, links back to the System status, and has no notification footer", () => {
    for (const locale of LOCALES) {
      const mail = renderTestMail(locale, "https://quiz.heig-vd.ch");
      expect(mail.subject).toContain("quiz.heig-vd.ch");
      expect(mail.text).toContain("https://quiz.heig-vd.ch/admin?tab=system");
      for (const part of [mail.subject, mail.text, mail.html]) expect(part).not.toMatch(/\{\w+\}/);
      // Not a notification: no preference chose it.
      expect(mail.text).not.toContain("/settings");
      expect(mail.html).not.toContain("/settings");
    }
    expect(renderTestMail("fr", "https://quiz.test").text).toContain("Retour à l'état du système");
  });
});

/*
 * The mails and the Teams app of each translated language are drafted, not
 * written (ADR-140 §2): the machine-checkable rules of the web app's copy
 * lint for that language hold here too, and every value keeps the English
 * placeholders.
 */
describe("the dictionaries of the other languages", () => {
  const en: Record<string, string> = serverText("en");
  const names = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join(" ");

  it.each(LOCALES.filter((l) => l !== FALLBACK_LOCALE))("%s keeps exactly the placeholders of the English", (locale) => {
    const text: Record<string, string> = serverText(locale);
    expect(Object.keys(text).filter((k) => names(text[k]!) !== names(en[k]!))).toEqual([]);
  });

  // The German rules of the web app's copy lint (`apps/web/src/i18n/copy.test.ts`:
  // eszett, quotation-marks, informal-address, semicolon, em-dash-aside), restated
  // here because that lint reads the web dictionaries only.
  it("writes Swiss German, addresses the reader as Sie, and uses guillemets", () => {
    const de: Record<string, string> = serverText("de");
    const offenders = Object.entries(de).filter(([, text]) =>
      /ß|[„“”]|; | — |\b([Dd]u|[Dd]ein(e|em|en|er|es)?|[Dd]ir|[Dd]ich|[Ee]uch|[Ee]uer|[Ee]ure[mnrs]?)\b/.test(text.replace(/\{\w+\}/g, "x")),
    );
    expect(offenders).toEqual([]);
  });

  // The Italian rules of the web app's copy lint (`apps/web/src/i18n/copy.test.ts`:
  // apostrophe-accent, quotation-marks, informal-address, capitalised-lei, semicolon,
  // em-dash-aside), restated here because that lint reads the web dictionaries only.
  it("writes Italian accents, addresses the reader as lei or with an infinitive, and uses guillemets", () => {
    const dict: Record<string, string> = serverText("it");
    const offenders = Object.entries(dict).filter(([, raw]) => {
      const text = raw.replace(/\{\w+\}/g, "x");
      return (
        /[„“”]|; | — /.test(text) ||
        /(^|[^\p{L}])(E|e|perche|piu|gia|puo|cioe|pero|sara|verra|attivita|qualita|unita|modalita|possibilita|citta)'(?![\p{L}])/iu.test(text) ||
        /(^|[^\p{L}'])(tu|tuo|tua|tuoi|tue|ti|te|voi|vostr[oaie])(?![\p{L}'])/iu.test(text) ||
        /[\p{Ll},;] (Lei|Sua|Suo|Sue|Suoi|Le)(?![\p{L}'])/u.test(text)
      );
    });
    expect(offenders).toEqual([]);
  });
});
