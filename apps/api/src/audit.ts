import { lt, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";

import type { Db, Tx } from "./db/client.js";
import type { AuditActorType } from "./db/auth.js";
import { auditLog, legacyClassroomAuditLog } from "./db/schema.js";
import { perApp } from "./perApp.js";

/**
 * Closed catalogue of audit actions: a typo in a trigger site is a compile
 * error, and this union is the reference for querying the log.
 */
export type AuditAction =
  | "api_token.create"
  | "api_token.revoke"
  /**
   * ADR-061: a first login took over the account the heig-classroom import
   * created for the same person (subject the user; `payload.key`:
   * `swiss_edu_id`, `institutional_address` or `private_address`;
   * `payload.previousSub`, the `classroom:` placeholder it replaced).
   */
  | "auth.account_adopted"
  /**
   * ADR-061: a first login matched more than one imported account, or an
   * address that is not unique; nothing adopted, a new account made (subject
   * that new user; `payload.key`, `payload.candidates`: the user ids).
   */
  | "auth.adoption_ambiguous"
  | "auth.dev_login"
  | "auth.login"
  | "auth.logout"
  | "auth.seb_launch"
  | "auth.seb_login"
  | "auth.seb_config_key_mismatch"
  | "auth.seb_refused"
  | "auth.session_superseded"
  /**
   * ADR-080 §6: an administrator read a teacher's assistant conversations —
   * one (subject the conversation, `payload.owner`), or their list (subject
   * the user). The owner's own reads are not traced.
   */
  | "assist.read"
  | "avatar.delete"
  | "avatar.update"
  | "attempt.close"
  /**
   * Issue #875: a member of the course's staff (or an administrator with
   * Super Powers) opened ONE student's paper — from the live dashboard
   * (`payload.view`: `live`, F-DASH-05, its grid's hover tooltip included)
   * or from a row of the grade table (`copy`). Subject the attempt;
   * `payload.evaluationId`. One entry per opening, not per request: the same
   * actor's reads of the same attempt through the same channel (a session,
   * a token: the actor type) are traced at most once every
   * {@link READ_TRACE_WINDOW_MS} ({@link readTracer}), whichever the view.
   * The whole-class reads (one question's answers for the class, the grading
   * table, the CSV, the per-question view) are not traced.
   */
  | "attempt.read"
  | "attempt.reopen"
  | "attempt.retake"
  /** ADR-122: a practice attempt started on an exercise that is over. */
  | "attempt.practice"
  | "attempt.staff_reset"
  | "category.create"
  | "category.delete"
  | "category.reorder"
  | "category.update"
  | "classroom.archive"
  | "classroom.create"
  | "classroom.delete"
  | "classroom.rename"
  | "classroom.unarchive"
  /**
   * The vocabulary of concepts (ADR-081, addendum §5). `propose`: a teacher
   * created a `proposed` concept (subject the concept; `payload.lang`,
   * `payload.label`, `payload.qualifier`). `edit`: its creator or the admin
   * changed a label, qualifier or description (`payload`: the patch, per
   * language). `delete`: the admin deleted a concept nothing referred to,
   * before the cut-over (second addendum §2; `payload.status`,
   * `payload.labels`). `validate`: the admin validated a concept
   * (`payload.labels`). `merge`: the admin merged the subject (the loser)
   * into a validated concept, in one transaction (`payload`: `loser` id, status,
   * labels and qualifiers, `winner` likewise, `moved` and `alreadyLinked` question ids,
   * `repointed` concept ids, `aliasesAdded` (the loser's labels kept as
   * aliases), `aliasesMoved` (its own aliases) and `aliasesDropped` (its
   * aliases the winner answered to already) texts; enough for a
   * reviewed SQL undo, ADR-081 fifth addendum). `alias_add` / `alias_remove`:
   * the admin added or removed a curated alias (subject the concept;
   * `payload.alias` the text, `payload.forced` for an add confirmed despite a
   * collision, with the `collidesWith` concept ids). `relation_add` /
   * `relation_remove`: the admin added or removed a relation (subject the
   * concept in the path; `payload.kind` `broader` or `related`,
   * `payload.target` the other concept id, and the target's `labels` on an
   * add). A merge also records `relationsOfLoser` (every edge that named the
   * loser), `relationsMoved` (the rewritten edges kept) and `relationsDropped`
   * (`broader` and `related` edges between the two, and `hierarchical`: related
   * edges whose pair became a broader pair), all `{ concept, target }` edges. The tag sorting's `sort` and
   * `sort_propose` rows of the past stay in the log, no longer written
   * (ADR-081, step (d)).
   */
  | "concept.alias_add"
  | "concept.alias_remove"
  | "concept.delete"
  | "concept.edit"
  | "concept.merge"
  | "concept.propose"
  | "concept.relation_add"
  | "concept.relation_remove"
  | "concept.validate"
  /**
   * ADR-139: a student contested the grading of a question (actor: the
   * student); subject the contestation, `payload.evaluationId`,
   * `payload.attemptId`, `payload.itemId`. Never the reason.
   */
  | "contestation.file"
  /**
   * ADR-139 §14: an assistant's proposal of the owner's answer to a
   * contestation was stored (actor: `api_key` through an MCP token, the
   * staff member through the portal); subject the contestation
   * (`payload.kind` `exam`, with `evaluationId`) or the project's (`kind`
   * `project`, with `projectId`, `repoId`, `criterionId`), `verdict`,
   * `points` (whether new points were proposed) and `accepted` (an accepted
   * answer, exams only). The platform's own analysis of a project's
   * contestation (amendment of 2026-12-11) is stored with the staff member
   * who asked as the `user` actor, `analysis: true` and the `model`. Never
   * the reply nor the rationale. Its confirmation is the owner's
   * `contestation.resolve` / `project_contestation.resolve`, with
   * `payload.proposal: true`. A discard is not audited: nothing a student
   * reads changes.
   */
  | "contestation.propose"
  /**
   * ADR-139: the course owner answered a contestation; subject the
   * contestation, `payload.evaluationId`, `payload.verdict` (`accepted` |
   * `refused`), `payload.points` (whether new points were written, as a
   * manual override audited beside it as `grading.override`),
   * `payload.gradingBefore` and `payload.gradingAfter` (the gradings in
   * force before and after the act). Never the reason nor the reply.
   */
  | "contestation.resolve"
  | "course.create"
  | "course.delete"
  | "course.staff_add"
  | "course.pools_update"
  /** The course's concepts replaced (ADR-081 §8); `payload.added` and `payload.removed` are concept ids. */
  | "course.concepts_update"
  | "course.staff_remove"
  | "course.staff_role_change"
  | "course.update"
  /**
   * The course's catalog of conditions (F-ORG-16, ADR-079 §5), written by
   * any staff member; subject the course, `payload.conditionId`. `create`:
   * `payload.kind`, `payload.text`; `update`: `payload.from` and
   * `payload.to` (`{ kind, text }`); `archive` / `unarchive`:
   * `payload.text`. A reorder is not traced: it changes no wording.
   */
  | "course.condition_create"
  | "course.condition_update"
  | "course.condition_archive"
  | "course.condition_unarchive"
  /**
   * The course's library (F-ORG-18, ADR-144), written by any staff member;
   * subject the course, `payload.documentId`, `payload.title`,
   * `payload.kind` (`pdf` | `markdown`) and `payload.bytes`. `rename` adds
   * `payload.from`, the title before. An upload of bytes the course already
   * holds changes nothing and is not traced. `delete` adds
   * `payload.evaluations`, the finished evaluations whose selection of it
   * went with it (ADR-144 §7), when there were any.
   */
  | "course.document_upload"
  | "course.document_rename"
  | "course.document_delete"
  /** An administrator set the course's quota of documents (F-ADMIN-10); `payload.from` and `payload.to`, in bytes. */
  | "course.documents_quota"
  /**
   * The online workspace (ADR-047, M6-06). `launch_issued`: a student's
   * launch token minted by the start route (subject the project;
   * `payload.jti`, `payload.mode` and, from a `seb` session, `payload.seb:
   * true` — NEVER the token, a bearer credential). `work_mode`: an owner set
   * a project's work mode (`payload.from`, `payload.to`). `sync_requested`:
   * the staff's *Resync*. `synced`: the portal accepted the project (a
   * system action; `payload.mode`, `payload.quotaHolder`). Nothing else of
   * a token, a secret or a Browser Exam Key is ever written here.
   * `git_token_issued` (ADR-078 §2): Quiz minted the portal an installation
   * token on one repository (`payload.userId`, `repository`, `githubRepoId`,
   * `permission`, `expiresAt`, the request's `jti` and, for a review
   * session's read grant, `reviewRepoId`, ADR-129 §8) — never the token.
   * `review_launched` (ADR-129 §8): a staff member launched a review
   * session of one repository (subject the project; `payload.projectRepoId`,
   * `repository`, `jti`, the caller's `reach` and, since ADR-147 §6, the
   * `image` it runs, null for the default) — never the token.
   * `distribution_review_launched` (ADR-147 §7): an owner launched a review
   * session of the project's distribution repository (subject the project;
   * `payload.repository`, `jti`, the caller's `reach`, the `image` it runs,
   * null for the default) — never the token. A distribution grant's
   * `git_token_issued` carries `reviewDistribution: true`.
   */
  | "codespace.launch_issued"
  | "codespace.review_launched"
  | "codespace.distribution_review_launched"
  | "codespace.work_mode"
  | "codespace.sync_requested"
  | "codespace.synced"
  | "codespace.git_token_issued"
  /**
   * ADR-089 §13, amendment of 2026-11-15 point 4: the portal session a kiosk
   * station's project sitting opened was closed (`session_closed`, once the
   * portal answered), or the close job gave up after its retries
   * (`session_close_failed`; the station stays held until an administrator's
   * Retire then Reactivate gets a close through). Subject the sitting, the
   * approving pairing (`kiosk_pairing`); `payload.projectId` (null once the
   * project is deleted), `payload.cause` (`SittingCloseCause`,
   * `modules/kiosk/sittings.ts`: `left`, `superseded`, `deadline`,
   * `expired`, `retired`, `swept`, and `restarted`, the station's code
   * request after a restart, amendment of 2026-11-16) and, on a failure, `payload.error`, the
   * portal's status — never a token.
   */
  | "codespace.session_closed"
  | "codespace.session_close_failed"
  /**
   * A course's workspace images (ADR-146 §4–§6), written by an owner with
   * the workspace grant; subject the course, `payload.imageId`,
   * `payload.name` and `payload.reference` (the owner's, canonical).
   * `image_renamed` adds `payload.from`; `image_refreshed` the admission it
   * asked for (`payload.candidate`, null when the digest in service was
   * already the tag's: nothing to do); `image_removed` the digest it had
   * in service (`payload.digestReference`).
   */
  | "codespace.image_added"
  | "codespace.image_renamed"
  | "codespace.image_refreshed"
  | "codespace.image_removed"
  /**
   * The portal's verdict on a course image's admission, mirrored by the
   * follow-up job (a system action; subject the course): `image_admitted`
   * once ready (`payload.imageId`, `digestReference`, `previous` — the
   * digest it replaced in service, null for the first —, `baseVersion`),
   * `image_refused` (`payload.imageId`, `candidate`, `reason`, `detail`;
   * the digest in service, if any, stays).
   */
  | "codespace.image_admitted"
  | "codespace.image_refused"
  /**
   * An owner set the image a project runs (ADR-146 §4); subject the project,
   * `payload.from` and `payload.to` (an image id, null for the default).
   */
  | "codespace.project_image"
  /** The teacher enabled the drill for a classroom (ADR-041 §6). */
  | "drill.enable"
  /** …and disabled it: its cards leave the sessions, their data is kept. */
  | "drill.disable"
  /** "Remove these questions from the drill": an evaluation's cards deleted (ADR-041 §10). */
  | "drill.cards_remove"
  /** "Allow drill" set on an evaluation (`payload.allowDrill`, ADR-041 §2). */
  | "drill.allow"
  /** ADR-122: the "practice after the due date" switch set (`payload.afterDue`). */
  | "evaluation.after_due"
  /**
   * ADR-152: who may sit an exam changed — its partial audience set,
   * widened, narrowed or given back to the whole classroom; subject the
   * evaluation, `payload.before` and `payload.after` (enrollment ids, null
   * for the whole classroom). Beside the `evaluation.update`,
   * `evaluation.create`, `evaluation.duplicate` or `evaluation.makeup` of
   * the same request. Never a name.
   */
  | "evaluation.audience"
  /**
   * ADR-152: a make-up organised from an exam; subject the new evaluation,
   * `payload.from` (the source). Its audience is the `evaluation.audience`
   * entry beside it.
   */
  | "evaluation.makeup"
  | "evaluation.close"
  /**
   * ADR-139: the owner closed the contestation window of a released exam
   * now, or extended it; subject the evaluation, `payload.action`
   * (`close` | `extend`) and `payload.closesAt`.
   */
  | "evaluation.contestation_window"
  /** The correction of an open exercise published, irreversibly (ADR-050). */
  | "evaluation.correction_publish"
  | "evaluation.create"
  | "evaluation.delete"
  | "evaluation.duplicate"
  | "evaluation.extend"
  | "evaluation.items_update"
  /**
   * ADR-108: an item's counting changed at grading time (normal, bonus,
   * neutralized); subject the evaluation, `payload.itemId`, `payload.before`,
   * `payload.after` and `payload.modifiedAfterRelease`.
   */
  | "evaluation.item_counting"
  /**
   * ADR-128: an answer accepted at grading time, or no longer; subject the
   * evaluation, `payload.itemId`, `payload.accepted` (true: accepted,
   * false: removed), `payload.part`, `payload.answer`, `payload.attemptId`
   * (null: everyone), `payload.regraded`, `payload.unchanged` and
   * `payload.modifiedAfterRelease`.
   */
  | "evaluation.answer_accepted"
  | "evaluation.items_versions"
  | "evaluation.pause"
  /**
   * ADR-148: the number of paper variants set (`payload.from`, `payload.to`),
   * or every variant drawn again (`evaluation.paper_redraw`, `payload.count`);
   * subject the evaluation. Never a seed.
   */
  | "evaluation.paper_variants"
  | "evaluation.paper_redraw"
  | "evaluation.resume"
  /**
   * ADR-025 §2 (amended 2026-11-27): the retake rule of an exercise widened
   * while students sit it; subject the evaluation, `payload.from` and
   * `payload.to` (the whole rule before and after). Beside the
   * `evaluation.update` of the same patch, whose `fields` do not say how.
   */
  | "evaluation.retakes_widened"
  | "evaluation.start"
  | "evaluation.state"
  | "evaluation.update"
  /**
   * F-GH-05 (M2-03): a user linked their GitHub account, or unlinked it;
   * subject the user, `payload.githubUserId` and `payload.login`. Never a token.
   */
  | "github.linked"
  | "github.unlinked"
  /** The GitHub account read is already another user's (`payload.githubUserId`): nothing written. */
  | "github.link_conflict"
  /** A linked account's login changed on GitHub, followed by its id (`payload.from`, `payload.to`). */
  | "github.renamed"
  /**
   * A classroom connected to a GitHub organization, or moved to another one
   * (F-GH-01): subject the classroom, `payload.orgId`, `payload.login`,
   * `payload.previousOrgId`. `unlink`: disconnected, `payload.orgId`.
   */
  | "github_org.link"
  | "github_org.unlink"
  /**
   * ADR-100: an organization granted to a course by a connect (subject the
   * course; `payload.orgId`, `login`, `classroomId`, `via`: `owner` — the
   * caller's linked account owns the organization — or `super_powers`), or
   * that grant removed by an admin with Super Powers (`revoke`: `orgId`).
   */
  | "github_org.grant"
  | "github_org.revoke"
  /**
   * Quiz's App found installed on an organization (subject the organization
   * row; `payload.installationId`, `payload.via`: `setup_url`, `listing`,
   * `healing`, `webhook`), or found uninstalled or suspended
   * (`installation_deleted`; from a webhook, `payload.action` says which).
   * A system action: GitHub said so, nobody asked.
   */
  | "github_org.installation_resolved"
  | "github_org.installation_deleted"
  /** GitHub suspended the installation, or lifted the suspension (`payload.suspended`, `payload.via`; M3-09b). */
  | "github_org.installation_suspended"
  /** The organization's login changed on GitHub (`payload.from`, `payload.to`, `payload.via`). */
  | "github_org.renamed"
  /** The organization no longer exists on GitHub (`status: deleted`). */
  | "github_org.deleted"
  | "grading.override"
  | "grading.regrade"
  | "grading.run"
  | "grading.validate"
  /**
   * The gradebook's staff writes (ADR-074, F-GBOOK-06; merge task M5-03a),
   * subject the classroom. `gradebook.mark_set`: `payload.activityKind` (the
   * activity's: `evaluation` | `project`), `activityId`, `enrollmentId`,
   * `before` and `after` (the mark: `{ kind, points, max, comment }`, null
   * for none), `override` (a real grade lay beneath); `mark_cleared`: the
   * same, `after` null. `column_updated`: `kind`, `activityId`, `before`
   * and `after` (`{ weight, counts, position, componentId }`, the weight in
   * whole percent since #545, the component since ADR-131), a draft's
   * included, and a duplicate's settings copied from its source (`before`
   * its mode's defaults; ADR-131). An evaluation template's settings
   * (ADR-131 §15) are the one `column_updated` whose subject is not the
   * classroom: subject the template (`evaluation`), as its `template.*`
   * entries, written or carried by "save as template". `mean_published` /
   * `mean_unpublished`: no payload. Never a grade of another student.
   */
  | "gradebook.mark_set"
  | "gradebook.mark_cleared"
  | "gradebook.column_updated"
  | "gradebook.mean_published"
  | "gradebook.mean_unpublished"
  /**
   * ADR-131: the course owner's writes to the components of the mean,
   * subject the COURSE. `component_created` and `component_deleted`:
   * `payload.componentId`, `name`, `weight`; `component_updated`:
   * `componentId`, `before` and `after` (`{ name, weight }`).
   */
  | "gradebook.component_created"
  | "gradebook.component_updated"
  | "gradebook.component_deleted"
  /**
   * A classroom's group sets (ADR-070, merge task M3-15a), subject the set,
   * by its staff. `group_set.create`: `payload.name`, `maxSize`; `update`:
   * the fields sent; `duplicate`: subject the NEW set, `payload.from`,
   * `name`; `delete`: `payload.name`. `group.create`: `payload.groupId`,
   * `name`; `rename`: `groupId`, `from`, `to`; `delete`: `groupId`, `name`;
   * `member_move`: `enrollmentId`, `from`, `to` (group ids, null: none);
   * `random_form`: `size`, `remainder`, `groups` (the new ones), `placed`.
   * Every write but the sets' creation and duplication also names
   * `payload.copies`: the projects whose copy it changed in its own
   * transaction (ADR-070 §4; always empty for a deletion, which no
   * following copy allows), and `deferred`: those whose moves out of or
   * into a group with a repository it left to the `group.sync` job
   * (M3-15b-2), their consequences confirmed. A write that would delete a
   * copy group with a repository (`409 has_repo`), or whose consequences
   * were not confirmed (`409 needs_confirmation`), audits nothing.
   */
  | "group_set.create"
  | "group_set.update"
  | "group_set.duplicate"
  | "group_set.delete"
  | "group.create"
  | "group.rename"
  | "group.delete"
  | "group.member_move"
  | "group.random_form"
  /** An admin opened a session as a student (ADR-034): actor the admin, subject the student. */
  | "impersonation.started"
  /** That session ended: signed out, or expired (`payload.reason`). */
  | "impersonation.ended"
  /**
   * ADR-151: a classroom's student rows over MCP. Subject the classroom;
   * `payload.unlockId`, `payload.connection` (`kind`: `oauth`, a grant's
   * id; `token`, a personal token's id) and `payload.level`. `unlock`: its
   * course owner unlocked them for that connection, from their own portal
   * session (`payload.duration`, `payload.expiresAt`); `unlock_revoke`: an
   * owner revoked it; `unlocked_read`: the connection READ them, one entry
   * per read (`payload.offset`, the page), the actor its token (`api_key`).
   * Never a row, a handle nor a figure; an aggregate-only read is not traced.
   */
  | "insights.unlock"
  | "insights.unlock_revoke"
  | "insights.unlocked_read"
  /**
   * The journal's staff writes (M4-03, M4-08, 04-journal §4.1, D27, ADR-057):
   * subject the classroom, `payload.mode` on every write of a mode. `create`
   * — a Quiz-mode journal, or a new repository — and `use` (one of the
   * organization's): `payload.fullName`, `githubRepoId`, `ref`, `rootPath`;
   * `remove`: the row and its copy dropped (`payload.pages`), a repository
   * kept; `refresh`; Quiz mode's page writes `save`, `add`, `delete`,
   * `upload`: `payload.path` (a save, the new `version`; an upload, `bytes`
   * and `blobSha`); `restore`: a revision made the page's content again,
   * `payload.path`, `revisionId`. The synchronisations themselves audit
   * nothing: their outcome is the journal's sync state.
   */
  | "journal.create"
  | "journal.use"
  | "journal.remove"
  | "journal.refresh"
  | "journal.save"
  | "journal.add"
  | "journal.delete"
  | "journal.upload"
  | "journal.restore"
  /**
   * One staff member invited as a collaborator of the journal's repository
   * (D27), `payload.permission` always `push`: `payload.userId`, `login`,
   * `fullName`, `outcome` (`pending`, `accepted`, `stale` — the link points at
   * no account —, `failed`).
   */
  | "journal.invite"
  /**
   * ADR-051 §5, §8: a station's attestation accepted, or failed (`payload.reason`
   * `refused` | `unavailable`). The subject is the station's device id, or
   * `unknown` when no known station's cookie came with the failure — never the
   * challenge, the response nor the cookie.
   */
  | "kiosk.attested"
  | "kiosk.attest_failed"
  /** A device attested for the first time: in the registry, `unnamed`. */
  | "kiosk.device_registered"
  /** An admin named or renamed a station (`payload.from`, `payload.to`). */
  | "kiosk.device_labeled"
  | "kiosk.device_retired"
  /** A retired station put back in service by an admin. */
  | "kiosk.device_reactivated"
  /**
   * ADR-051 §7: a student approved a station's pairing from their phone
   * (subject the pairing; `payload.evaluationId` — or `payload.projectId`
   * for a supervised project, ADR-089 §13 — and `payload.deviceId`), or a
   * pairing was refused (`payload.reason`: `code` — a wrong, expired or used
   * code, counted towards the limit —, `evaluation` or `project`). Never a code.
   */
  | "kiosk.paired"
  | "kiosk.pair_refused"
  /**
   * ADR-051 §7, the supervisor's fallback: a staff member approved a
   * station's pairing for a student without a phone (subject the pairing;
   * `payload.evaluationId`, `payload.userId`, `payload.deviceId`). The actor
   * is the staff member; the session it opens has none. Never a code.
   */
  | "kiosk.assigned"
  /**
   * ADR-051 §6: the station a kiosk session sits on was suspended
   * (`payload.reason`: `refused` or `silent`), or its suspension lifted by an
   * accepted attestation. Subject the station's device id; the payload names
   * the student and the evaluation — or the project (ADR-089 §13) — it sat,
   * when it sat one.
   */
  | "kiosk.suspended"
  | "kiosk.resumed"
  /**
   * An admin saved the LLM gateway's settings (ADR-058): `payload` the model
   * and the cap when they changed, and `key: "set" | "removed"` — NEVER the key.
   */
  | "llm.settings"
  /** An admin ran the connection test (ADR-058 §6): `payload.ok`, and the error code. */
  | "llm.test"
  | "oauth.grant"
  | "oauth.refresh_replay"
  | "oauth.revoke"
  | "poll.create"
  | "poll.end"
  /** A teacher's word on a brainstorm's ideas (ADR-071): `payload` is the action. */
  | "poll.ideas"
  | "poll.keep"
  | "poll.reveal"
  | "pool.asset_upload"
  | "pool.create"
  | "pool.delete"
  | "pool.member_update"
  /** The owner published the pool in the catalogue, or took it back (ADR-013, 2026-10-10). */
  | "pool.publish"
  | "pool.unpublish"
  /** The owner turned the night's LLM review on or off (ADR-060 §1): `payload.enabled`. */
  | "pool.review"
  | "pool.share"
  /** A teacher (un)subscribed to a public pool (ADR-095). */
  | "pool.subscribe"
  | "pool.unsubscribe"
  | "pool.transfer"
  | "pool.unshare"
  | "pool.update"
  /**
   * ADR-125 §9, §12: a staff member handed in a student's paper copy,
   * subject the paper attempt; `payload.evaluationId`, `userId` (the
   * student), `examDate`, `variant` (its number, ADR-148), and
   * `supersededAttemptId` when it replaced an attempt — which then counts
   * nowhere.
   */
  | "paper.enter"
  /** ADR-125 §15: the scan of a paper copy attached or replaced, subject the attempt; `evaluationId`, `mime`, `bytes`. */
  | "paper.scan_upload"
  /** ADR-125 §15: a staff member opened a paper copy's scan, subject the attempt; `evaluationId`. A read, traced like `attempt.read`. */
  | "paper.scan_read"
  /**
   * A person downloaded their own data (N-DATA-04, ADR-112 §10), subject the
   * user, actor the user. `payload`: counts only — `classrooms`,
   * `gradeRows`, `feedback`, `projects`, `drillClassrooms`, `hours` —
   * never a title, a grade or an address. A read, traced like `attempt.read` and `assist.read`.
   * The student's two documents (ADR-112 amendment of 2026-11-03) carry a
   * `kind` instead: `student-copy` with `attemptId`, `handout` (the blank
   * print of a past series) with `evaluationId`.
   */
  | "privacy.export"
  /**
   * A project's lifecycle (F-PROJ-01, F-PROJ-03, F-PROJ-16; merge task
   * M3-02), subject the project. `create`: `payload.slug`, `source`,
   * `distribution` (full names); `update`: the fields sent; `publish`:
   * `payload.startAt`, `deadlineAt` — `auto_publish` the same, by the
   * ticker (M3-05); `schedule` (ADR-127): `payload.startAt`, `deadlineAt`,
   * the draft armed; `unschedule`: back to a draft, no payload; `delete`:
   * `payload.name`, `slug`, `source`, `distribution`, `receipts` (the push
   * receipts purged) — no repository is ever deleted on GitHub; `archive`,
   * `unarchive`.
   */
  | "project.create"
  | "project.update"
  | "project.delete"
  | "project.schedule"
  | "project.unschedule"
  | "project.publish"
  | "project.auto_publish"
  | "project.archive"
  | "project.unarchive"
  /**
   * A staff member's own `pull` on the distribution repository (ADR-062,
   * amendment of 2026-10-26), subject the project: `payload.fullName`,
   * `login`, `permission`, `status` (`pending`, `accepted`). Never a token.
   */
  | "project.distribution_access"
  /**
   * A project's deadline (F-PROJ-09, F-PROJ-11; merge task M3-05a), subject
   * the project. By the ticker: `deadline_applied` (`payload.deadlineAt`;
   * the project `locked`); by the `project.deadline` job,
   * `deadline_enforced` — one entry per pass that changed something on
   * GitHub, `payload.strategy`, `locked` (an archive counted as a lock),
   * `unlocked`, `committed`, `deleted` (counts) and `failed` (full names):
   * the facts M3-09's `project_deadline_applied` notice is worded from. By
   * the staff: `deadline_reopened` — a deadline already applied moved later,
   * `payload.deadlineAt`, `previous`, `repos` (the repositories reopened);
   * `closed_now` — *Close now* (#1147, ADR-064 amendment of 2026-11-18), the
   * course owner's: `payload.deadlineAt` (the server's now), `previous`,
   * `extensions` (the ids of the repositories whose own deadline was taken back).
   */
  | "project.deadline_applied"
  | "project.deadline_enforced"
  | "project.deadline_reopened"
  | "project.closed_now"
  /**
   * One pass of a reconciliation (N-RES-08, ADR-011; merge task M3-06),
   * subject the scheduled task (`reconcile.grades`, `reconcile.repos`, `reconcile.ci`), one
   * entry per pass that changed something or stopped: `payload.repos`
   * (read), `runsIngested`, `reinvited`, `accepted` (invitations found
   * accepted), `heads` (last commits moved), `renamed`, `deleted` (counts),
   * `stoppedOnRateLimit`.
   */
  | "project.reconciled"
  /**
   * The release (F-PROJ-14, D05; merge task M3-08b), subject the project:
   * the final scores snapshotted per repository — `payload.first` (never
   * released before: the one release M3-09 notifies), `repos` (snapshots
   * written), `scored` (with a final score). A release again is audited
   * again and rewrites the snapshots.
   */
  | "project.release"
  /**
   * ADR-145: the course owner opened an `online_seb` project's repositories
   * to their students, read-only, or closed them again; subject the project.
   * `repos_opened`: `payload.openable` and `nothingToOpen` (the student
   * repositories the opening reaches, and those it leaves closed);
   * `repos_closed`: `payload.openedAt` (since when they were open). The
   * invitations and the revocations of the `project.repos_access` job are
   * audited one by one (`project_group.repo_invite`, `via: "repos.open"`;
   * `project_group.repo_revoke`, `via: "repos.close"`). No token, ever.
   */
  | "project.repos_opened"
  | "project.repos_closed"
  /**
   * ADR-139 §13: the owner closed the contestation window of a released
   * project graded by criteria now, or extended it; subject the project,
   * `payload.action` (`close` | `extend`) and `payload.closesAt`.
   */
  | "project.contestation_window"
  /**
   * *Resync with the set* (ADR-070 §4, §6; merge task M3-15b-2b), subject
   * the project: `payload.digest` of the consequences confirmed (null when
   * none needed it), `consequences` (their count), `frozenRepos` (the
   * frozen repositories they touch, full names), `applied` (a part touching
   * no repository applied at once), `deferred` (the steps stored for the
   * `group.sync` job, audited `via: "group.resync"`).
   */
  | "project.group_resync"
  /**
   * A student's Accept (F-PROJ-05, merge task M3-03), subject the
   * `project_repos` row. `accept`: `payload.repo` (the student's own full
   * name), `invitation`, `protected` (false: a plan without rulesets);
   * `accept_failed`: `payload.notify` — true on the row's FIRST failure
   * only, which `project_provision_failed` tells the staff about
   * (F-NOTIF-13, M3-09b), never for an invitation GitHub refused (the
   * student relinks); `payload.reason`: `repo_name_taken`,
   * `invitation_refused` or `github_error`.
   */
  | "project.accept"
  | "project.accept_failed"
  /**
   * The review dispatches (F-PROJ-11; merge task M3-05b), by the
   * `project.dispatch` job, subject the project, one entry per pass that
   * changed something: `review_dispatched` — the final reviews,
   * `checkpoint_dispatched` — one checkpoint's, `payload.checkpointId` and
   * `name` besides; both `dispatched`, `deleted` (404: the repository gone),
   * `unconfirmed` (counts: GitHub's answer never came, never sent again) and
   * `failed` (full names: GitHub refused, sent again on the next pass).
   * A milestone of a project graded by criteria on a schema-2 snapshot
   * (ADR-106 §5), by the ticker: `checkpoint_dispatched` with
   * `payload.checkpointId`, `name` and `passes` (the milestone passes
   * claimed; nothing goes to GitHub). The
   * `quiz-grade` dispatch of a schema-3 project's CI pass (ADR-119 §6), by
   * the `project.ci` job, one entry per repository and dispatch (a
   * schema-3 milestone has no claim-time entry):
   * `review_dispatched` (the final pass, a Regrade) or
   * `checkpoint_dispatched` (a milestone), `payload.repoId`, `passId`,
   * `trigger`, `checkpointId`, `sha` (the target) and `outcome`
   * (`dispatched`, `unconfirmed`, `missing`: the repository gone, `refused`).
   */
  | "project.review_dispatched"
  | "project.checkpoint_dispatched"
  /**
   * The source's sync (F-PROJ-12; merge task M3-07), subject the project.
   * By the staff: `sync_requested` — the distribution repository updated in
   * the request, `payload.changed` (the branches whose content changed),
   * `sourceHeads` (the source's shas now handed out, by branch), `message`
   * (the teacher's message to the students, ADR-132 §10, null without
   * one); by the
   * `project.sync` job: `synced` — one entry per pass, `payload.opened`,
   * `updated`, `upToDate`, `failed`, `skipped` (counts) and `failedRepos`
   * (full names: the next sync retries them); `sync_failed` — the
   * distribution repository could not be updated, `payload.reason`
   * (`source_rewritten`: the `whole` strategy cannot fast-forward a rewritten
   * source; `github`: GitHub or git failed), nothing was changed.
   */
  | "project.sync_requested"
  | "project.synced"
  | "project.sync_failed"
  /**
   * Grading by criteria (ADR-106 §2), subject the project.
   * `grading_mode`: the mode switched, `payload.from`, `to`, `fileSha` (the
   * `criteria.yml` loaded with a switch to `criteria`, else null);
   * `criteria_reload`: the source's `criteria.yml` read, `payload.trigger`
   * (`grading_mode`, `reload`, `publish`, `sync`), `ok`, and either
   * `fileSha`, `sourceSha`, `criteria` (their count) or `errors` (their
   * count; a refused file leaves the last snapshot).
   */
  | "project.grading_mode"
  | "project.criteria_reload"
  /**
   * ADR-119 §11 (L-06b): the removed `score_is_grade` scale left the
   * project, written once by migration `0122` (never by the application),
   * by the system, subject the project: `payload.from` (`score_is_grade`),
   * `released` (whether the project was released then), and the counts
   * converted from a mark out of 6 to points out of 5 — `runs`,
   * `teacherScores`, `releasedScores`, `gradebookMarks` (the staff's
   * `score` marks of the project's column).
   */
  | "project.scale_migrated"
  /**
   * A Regrade by the staff (ADR-106 §4), both subject the project, each
   * action counted by its own three a day: `project.regrade` —
   * `payload.passId`, `repos` (their count), the project's cap;
   * `project_repo.regrade` — `payload.passId`, `repoId`, that repository's.
   * For a schema-3 project (ADR-119 §6) each repository's pass is its own:
   * `passId` is the first's, `passIds` (the project's) all of them;
   * `afterRelease: true` when the project was released and the staff
   * acknowledged it (ADR-132 §5).
   */
  | "project.regrade"
  | "project_repo.regrade"
  /**
   * The grading screen (ADR-106 §8), subject the repository:
   * `criterion_graded` — a teacher's points for one criterion,
   * `payload.criterionId`, `points` (`before`: the points it replaced, or
   * null); `validated` — its proposed rows marked validated,
   * `payload.criteria` (their count), `bulk` (by *Validate the rest*).
   */
  | "project_repo.criterion_graded"
  | "project_repo.validated"
  /**
   * ADR-139 §13, a criterion's contestation, subject the contestation:
   * `file` — a member of the repository contested a criterion (actor: the
   * student), `payload.projectId`, `repoId`, `criterionId`; `resolve` — the
   * course owner answered it, `payload.projectId`, `repoId`, `criterionId`,
   * `verdict` (`accepted` | `refused`), `points` (whether new points were
   * written, audited beside it as `project_repo.criterion_graded`),
   * `gradeBefore` and `gradeAfter` (the criterion's rows in force before
   * and after the act). Never the reason nor the reply.
   */
  | "project_contestation.file"
  | "project_contestation.resolve"
  /**
   * A review checkpoint authored or removed by the staff (F-PROJ-11; merge
   * task M3-05b), subject the checkpoint: `payload.projectId`, `name`,
   * `dueAt`, `offsetDays` (null: an absolute date).
   */
  | "project_checkpoint.create"
  | "project_checkpoint.delete"
  /**
   * What GitHub's webhooks did to a student's repository (F-PROJ-08,
   * F-PROJ-18; merge task M3-04), by the system, subject the
   * `project_repos` row. `restore`: `payload.files`, `sha` (the App's
   * restore commit), `head` (the push it answered); `revert_cap`: a sixth
   * restore in an hour refused, the protection suspended until the staff
   * re-enable it (M3-08) — `payload.files`, `head`; `deleted`: the
   * repository deleted on GitHub, `payload.via` (`webhook`, `deadline`:
   * the 404 a deadline's step met, M3-05a, or `dispatch`: a review
   * dispatch's, M3-05b).
   */
  | "project_repo.restore"
  | "project_repo.revert_cap"
  | "project_repo.deleted"
  /**
   * A repository's deadline and lock (F-PROJ-09, D13 amended; merge task
   * M3-05a), subject the `project_repos` row. By the staff: `deadline_set`
   * (its own deadline, `payload.deadlineAt` — null: the project's again —,
   * `previous`, `reopened`), `lock` and `unlock` (the staff's hand,
   * `payload.staffLock`). By the deadline job: `archived` — the lock fell
   * back to archiving the repository (H8, a plan without rulesets). By the
   * ticker: `deadline_applied` (its provisional freeze) and `frozen` (the
   * definitive one), `payload.projectId`, `deadlineAt` (its effective one).
   * `review_skipped` (M3-05b): a repository frozen gets no final review,
   * degraded — `payload.projectId`, `reason`: `archived` (as its lock, H8)
   * or `protection_suspended` (F-PROJ-08); by the ticker at its freeze, or
   * by the deadline job archiving a repository already frozen.
   */
  | "project_repo.deadline_applied"
  /** The online workspace collected at the repository's deadline, or why not (ADR-130 §7): payload `{ projectId, outcome, reason, branch, sha, deadlineAt }`. */
  | "project_repo.workspace_collected"
  /**
   * ADR-149 §7: the work mode widened to `push` (`online` to `hybrid`), and
   * the `project.repos_access` job brought the repository's access already
   * given up to it on GitHub; by the job, subject the `project_repos` row,
   * payload `{ projectId, collaborators, invitations }` (how many seats and
   * pending invitations it raised). Only a repository where something
   * changed; never a token.
   */
  | "project_repo.access_widened"
  | "project_repo.frozen"
  | "project_repo.deadline_set"
  | "project_repo.lock"
  | "project_repo.unlock"
  | "project_repo.archived"
  | "project_repo.review_skipped"
  /**
   * A graded run of the CI (ADR-119 §6), by the system, subject the
   * `project_repos` row: `ci_tampered` — the run answered the pass's
   * nonce, but a protected file differs from the distribution's, so its
   * results are not read and the pass's automatic criteria get the reason
   * `ci_tampered`; `payload.projectId`, `passId`, `workflowRunId`,
   * `target` (the paths differing at the target commit: `criteria.yml`,
   * the protected list) and `head` (at the run's head: the grading
   * workflow). The final and milestone dispatches themselves reuse
   * `project.review_dispatched` and `project.checkpoint_dispatched`.
   */
  | "project_repo.ci_tampered"
  /**
   * A v3 pass's graded commit (ADR-132 §2), by the system, subject the
   * `project_repos` row. `grade_grafted`: the target with the protected
   * files (`criteria.yml` included) of the distribution commit, pushed to
   * `refs/quiz-grade-<pass>/graded`; `payload.projectId`, `passId`, `target`,
   * `gradedSha`, `distributionSha`, `count` and `paths` (the paths it
   * changed, at most 100 and 8 KiB of them). `grade_graft_failed`: none could
   * be built, the pass settled `ci_unavailable`; `payload.projectId`,
   * `passId`, `target`, `cause` (`too_large`: the repository above the
   * ceiling; `failed`: GitHub or git failed every try). Never a token.
   */
  | "project_repo.grade_grafted"
  | "project_repo.grade_graft_failed"
  /**
   * The staff's writes on a repository (F-PROJ-07, F-PROJ-08, F-PROJ-14;
   * merge task M3-08b), subject the `project_repos` row. `grade_override`:
   * the teacher's score, `payload.before` and `after` (`points`, `max`,
   * `comment`; null when none); `protection_reenabled`: the protected files
   * restored again, `payload.suspendedAt`; `invite_resent`: a pending
   * invitation sent again with `push`, `payload.logins` (the accounts
   * invited: the student, or a group's members still out), and
   * `invitationStatus` as GitHub answered.
   */
  | "project_repo.grade_override"
  /**
   * The grade adjustment of a repository set, replaced or cleared (ADR-135),
   * subject the `project_repos` row: `payload.before` and `after` (`kind`,
   * `value`, `comment`, `base` the grade it applied to, `grade` the grade
   * it gave; null when none) and `cleared`. The adjustment's only history.
   */
  | "project_repo.grade_adjust"
  | "project_repo.protection_reenabled"
  | "project_repo.invite_resent"
  /**
   * The daily reconciliation applied the `hgc-protect` ruleset a plan
   * without rulesets had left out (M3-14k), subject the `project_repos`
   * row — `payload.projectId`, `rulesetId`, `via` (`reconcile`).
   */
  | "project_repo.protected"
  /**
   * A GitHub account let into, or out of, a project repository for a roster
   * line (ADR-048 lot 2, ADR-070 §4–§5; merge task M3-15b), subject the
   * `project_repos` row — a group's, or (a revocation) a student's own.
   * `repo_invite`: `payload.repo`, `enrollmentId`, `login`, `invitation`
   * (`pending` | `accepted`), `via` (`accept`, `link`, `group.sync` — a
   * set's move, M3-15b-2 —, `group.resync` — a resync's, M3-15b-2b —,
   * `reconcile` — the daily re-invite, M3-06; a resend audits
   * `project_repo.invite_resent`);
   * `repo_revoke`: `payload.repo`, `enrollmentId`, `login` (null: none was
   * ever invited), `outcome` (`ok` | `skipped`), `reason` of a skip
   * (`app_not_installed`, `repo_deleted`, `not_provisioned`,
   * `account_gone`, `not_invited`), `invitationsCancelled` of a
   * revocation, `via` (`roster.remove`, `roster.unclaim`, `roster.update`,
   * `roster.self_enroll`, `group.sync`, `group.resync`,
   * `account.pseudonymize`).
   */
  | "project_group.repo_invite"
  | "project_group.repo_revoke"
  | "question.copy"
  | "question.create"
  | "question.delete"
  | "question.deprecate"
  | "question.move"
  | "question.publish"
  /**
   * `question.report` (issue #680): a reader reported a problem; the target
   * is the question, `payload.reportId` and `poolId`, never the message.
   * `question.report_resolve`: a writer resolved one; `payload.reportId`,
   * `poolId`, `replied` (whether a reply was given).
   */
  | "question.report"
  | "question.report_resolve"
  | "question.restore_version"
  | "question.stats_reset"
  | "question.update"
  | "results.release"
  | "results.rerelease"
  | "results.unrelease"
  /**
   * One line added by hand (ADR-133), subject the line: `payload.email`, and
   * `picked` — the address of a search result, named from its account, or
   * an address typed.
   */
  | "roster.add"
  | "roster.claim"
  | "roster.claim_conflict"
  | "roster.import"
  | "roster.remove"
  | "roster.self_enroll"
  | "roster.unclaim"
  | "roster.update"
  /**
   * An admin switched Super Powers on for one portal session (ADR-054):
   * actor and subject the admin, `payload.until` the server's end of it.
   */
  | "superpowers.enabled"
  /** …and they went off: `payload.reason` is `manual`, `expired`, `logout` or `revoked` (the account pseudonymized within the hour). */
  | "superpowers.disabled"
  /**
   * A survey's life cycle (ADR-153 §15), subject the survey: the staff's
   * acts and the ticker's, NEVER a student's save or send (the log keeps an
   * author and a time for three years). `create`: `payload.classroomId`;
   * `schedule`: `opensAt`, `closesAt`; `open`, by Publish or by the ticker
   * (actor `system`): `closesAt`; `close_date`, an open survey's close date
   * moved: `from`, `to`; `update`, a token's edit of a scheduled survey
   * (§25, amended 2026-12-12: an assistant's write after the teacher's
   * check): `fields`, their names, never their content; `close`, by the
   * course owner's Close now or by the
   * ticker: `responses`, how many were detached (§13); `duplicate`, subject
   * the copy: `from`, `classroomId`; `delete`: `title`, `state`;
   * `export`, a part of a closed survey's export downloaded: `part`, `format`;
   * `text_mark`, a free text shown to the class or hidden (§20): `textId`,
   * `shown` — never the text; `analysis`, an AI text a member of the staff
   * asked for, stored (§22): `kind` (`staff`, the teacher's analysis;
   * `class`, the class synthesis), `model`, the actor the requester —
   * never the text nor a text it read; `synthesis_show`, the class
   * synthesis switched on or off the presentation by a member of the
   * staff (§22, 2026-12-13): `shown`, nothing else.
   */
  | "survey.create"
  | "survey.schedule"
  | "survey.open"
  | "survey.close_date"
  | "survey.update"
  | "survey.close"
  | "survey.duplicate"
  | "survey.delete"
  | "survey.export"
  | "survey.text_mark"
  | "survey.analysis"
  | "survey.synthesis_show"
  /**
   * An admin sent themselves the test e-mail of the System status (ADR-055
   * §6): actor and subject the admin, `payload.outcome` and `payload.error`
   * (a class, `http_502`) — never the address.
   */
  | "system.test_mail"
  // historical: old rows; no trigger since the cut-over to concepts (ADR-081)
  | "tag.describe"
  /** An admin paused, resumed or changed the period of a scheduled task (D10; `payload` the patch). */
  | "task.configure"
  /** An admin's "Run now" of a scheduled task (D10). */
  | "task.run_now"
  | "template.create"
  | "template.delete"
  | "template.instantiate"
  | "template.pull"
  | "template.update"
  | "teams.link"
  | "teams.unlink"
  | "teacher.grant"
  /** An administrator changed a teacher's workspace grant (ADR-047 §4; `payload`: the fields changed). */
  | "teacher.codespace_grant"
  | "teacher.revoke"
  /**
   * The training course (ADR-105). `install`: the `training.install` task
   * created or updated the content's public pool (a system action; subject
   * the pool; `payload.questions` the created, updated and unchanged
   * counts, `payload.poolCreated`); a run that changed nothing is not
   * traced. `provision`: a teacher provisioned their own training course
   * (subject the course; `payload.classroomId`, `payload.code`); the
   * idempotent second call writes nothing and traces nothing.
   */
  | "training.install"
  | "training.provision"
  /**
   * ADR-117: an account was pseudonymized, its identity replaced, its row
   * and what it did kept under the same id. Subject the user; `payload`:
   * `userId` and `by` (`lifecycle`: the inactivity job; `self`: the person,
   * from their settings; `admin`: an administrator), nothing else. The
   * audit log keeps the identity its earlier entries name (ADR-003 §5).
   */
  | "user.anonymized";

/**
 * Append-only audit log (NFR-05, AU-42). The trigger `audit_log_immutable`
 * (migration 0133) refuses every UPDATE on this table, and the DELETE of a
 * row younger than three years (ADR-003 §5, N-SEC-09).
 */
export async function audit(
  db: Db | Tx,
  entry: {
    actorUserId?: string | null;
    actorType: AuditActorType;
    action: AuditAction;
    subjectType: string;
    subjectId: string;
    payload?: unknown;
    /** The server's instant, when a rule reads the entry back by time. */
    at?: Date;
  },
) {
  await db.insert(auditLog).values({
    actorUserId: entry.actorUserId ?? null,
    actorType: entry.actorType,
    action: entry.action,
    subjectType: entry.subjectType,
    subjectId: entry.subjectId,
    payload: entry.payload ?? null,
    ...(entry.at ? { createdAt: entry.at } : {}),
  });
}

/**
 * The scheduled task `audit.purge` (ADR-003 §5, amended 2026-11-05;
 * N-SEC-09): the rows of `audit_log` and `legacy_classroom_audit_log` past
 * their three years. The SQL function `audit_log_retention_cutoff()`
 * (migration 0133) owns that value, and the tables' triggers read it too, so
 * the purge never asks for a row they would refuse. One statement per table:
 * after the first run a day's worth of rows is what goes. Returns how many
 * rows went, never what they said.
 */
export async function purgeAuditLog(db: Db): Promise<number> {
  const cutoff = sql`audit_log_retention_cutoff()`;
  const audit = await db.delete(auditLog).where(lt(auditLog.createdAt, cutoff)).returning({ id: auditLog.id });
  const legacy = await db
    .delete(legacyClassroomAuditLog)
    .where(lt(legacyClassroomAuditLog.createdAt, cutoff))
    .returning({ id: legacyClassroomAuditLog.id });
  return audit.length + legacy.length;
}

/** Who an audit entry names as acting: a person (through a session or a token), or the system. */
export interface AuditActor {
  actorUserId: string | null;
  actorType: AuditActorType;
}

/** The ticker, a job, a webhook: nobody asked. */
export const SYSTEM_ACTOR: AuditActor = { actorUserId: null, actorType: "system" };

/**
 * The actor of an HTTP request, for a service that audits for itself: the
 * person acting, who is not the user when a session was delegated (ADR-027),
 * `api_key` when they asked through a personal API token (ADR-022),
 * `assistant` when the teacher assistant runs a write its teacher confirmed
 * (ADR-080 P3, decision 8; the teacher is the actor user).
 */
export function actorOf(req: FastifyRequest): AuditActor {
  return {
    actorUserId: req.auth?.actorUserId ?? req.user?.id ?? null,
    actorType: req.authVia === "token" ? "api_key" : req.authVia === "assistant" ? "assistant" : "user",
  };
}

/** A payload with the assistant's tool beside it, when the request is the assistant's (ADR-080 P3, decision 8). */
function withAssistTool(req: FastifyRequest, payload: unknown): unknown {
  if (req.authVia !== "assistant" || !req.assistTool) return payload;
  if (payload === undefined || payload === null) return { assistTool: req.assistTool };
  if (typeof payload === "object" && !Array.isArray(payload)) return { ...payload, assistTool: req.assistTool };
  return payload;
}

/** What {@link tracer} hands a route module: one line per audited write. */
type Trace = (
  req: FastifyRequest,
  action: AuditAction,
  subjectType: string,
  subjectId: string,
  payload?: unknown,
) => Promise<void>;

/**
 * The audit entry of a route, with the four constant fields already filled:
 * the actor is the caller, and the actor type is `user` because an HTTP route
 * is by definition something a person asked for — or `api_key` when that
 * person asked through a personal API token (ADR-022), an MCP client
 * included. Everything a call site still has to say is what happened and to
 * what.
 *
 * `action` stays an {@link AuditAction}, so a typo at a trigger site is a
 * compile error (invariant 9). Every audited route today runs behind a
 * session or a token, so the actor is never null; the `?? null` is defensive only, for
 * the column is nullable and a public route could one day be audited.
 */
export function tracer(app: FastifyInstance): Trace {
  return (req, action, subjectType, subjectId, payload) => {
    const recorded = withAssistTool(req, payload);
    return audit(app.db, {
      ...actorOf(req),
      action,
      subjectType,
      subjectId,
      ...(recorded === undefined ? {} : { payload: recorded }),
      // The server's clock (invariant 5): a rule may read the entry back by time.
      at: app.clock.now(),
    });
  };
}

/**
 * Issue #875: how long one person's reads of one subject count as ONE
 * opening. The live dashboard re-fetches an open paper on every frame and its
 * grid fetches one on hover: an entry per request would bury the log.
 */
export const READ_TRACE_WINDOW_MS = 15 * 60_000;

/**
 * The keys traced in the last window, in the process's memory (the API is
 * one process; a restart forgets them, and at worst one more entry is
 * written). The audit log itself is never read on this path. A key is
 * forgotten once its window has passed, so the map holds at most the keys
 * traced during one window.
 */
export class RecentReads {
  private readonly traced = new Map<string, number>();

  constructor(private readonly windowMs: number) {}

  /** True when `key` was not traced in the window ending at `nowMs`; it then counts as traced now. */
  claim(key: string, nowMs: number): boolean {
    // A key is (re)inserted at the end when traced, so the map runs from the
    // oldest entry and the expired ones are a prefix of it.
    for (const [k, at] of this.traced) {
      if (nowMs - at < this.windowMs) break;
      this.traced.delete(k);
    }
    const at = this.traced.get(key);
    if (at !== undefined && nowMs - at < this.windowMs) return false;
    this.traced.delete(key);
    this.traced.set(key, nowMs);
    return true;
  }

  /** Gives `key` back when its entry could not be written, so the next read traces it. */
  release(key: string): void {
    this.traced.delete(key);
  }

  /** How many keys are held: the only way to observe that expired ones are dropped, not just ignored. */
  get size(): number {
    return this.traced.size;
  }
}

const recentReads = perApp<RecentReads>();

/** Called once from `buildApp`: one {@link RecentReads} for every plugin of the application. */
export function registerReadTrace(app: FastifyInstance): void {
  recentReads.set(app, new RecentReads(READ_TRACE_WINDOW_MS));
}

/**
 * {@link tracer} for an audited READ: the same entry and the same actor (the
 * person acting, a token's owner as `api_key`), but at most one per actor
 * (user AND actor type: a token's read is not hidden by a session's), action
 * and subject every {@link READ_TRACE_WINDOW_MS} on the server's clock. A
 * call site traces once its loader and its service have succeeded.
 */
export function readTracer(app: FastifyInstance): Trace {
  const trace = tracer(app);
  return async (req, action, subjectType, subjectId, payload) => {
    const reads = recentReads.get(app);
    if (!reads) throw new Error("readTracer: registerReadTrace(app) was not called");
    const { actorUserId, actorType } = actorOf(req);
    const key = `${actorUserId}|${actorType}|${action}|${subjectType}|${subjectId}`;
    // Claimed before the write, so two requests in flight write one entry.
    if (!reads.claim(key, app.clock.now().getTime())) return;
    try {
      await trace(req, action, subjectType, subjectId, payload);
    } catch (err) {
      reads.release(key);
      throw err;
    }
  };
}
