/**
 * `@quiz/domain` — the pure business rules (invariant 8).
 *
 * No database, no HTTP, no `Date.now()`: every function is total, deterministic
 * and unit-tested, and the current instant is always injected by the caller.
 *
 * `gridRouter` is deliberately absent: a canvas algorithm (the diagram's and
 * the circuit's A*), not a rule the apps consume; it is reached by its subpath.
 */
export * from "./acceptance.js";
export * from "./activity.js";
export * from "./afterDue.js";
export * from "./attemptGate.js";
export * from "./audience.js";
export * from "./admission.js";
export * from "./batchable.js";
export * from "./blocks.js";
export * from "./brainstorm.js";
// The calculator engines' own helpers (`binary`, `settle`, `CONSTANTS`…) stay
// inside the package: the barrel publishes the keypad's API only.
export {
  display,
  expression,
  formatNumber,
  initialCalculator,
  press,
  type AngleUnit,
  type BinaryOp,
  type CalculatorError,
  type CalculatorKey,
  type CalculatorState,
  type TrigFn,
  type UnaryFn,
} from "./calculator.js";
export {
  displayRpn,
  initialRpn,
  levelsRpn,
  pressRpn,
  type RpnState,
} from "./rpn.js";
export * from "./categorizeScore.js";
export {
  extractScore,
  SCORE_ANNOTATION_TITLE,
  type AnnotationLike,
  type ScoreParse,
} from "./ciScore.js";
export * from "./clockMode.js";
export * from "./cloze.js";
export * from "./conceptRelationCandidates.js";
export * from "./conceptMap.js";
export * from "./conceptRelations.js";
export * from "./concepts.js";
export * from "./conceptWrites.js";
export * from "./compareOutput.js";
export * from "./contestation.js";
export * from "./outputDiff.js";
export * from "./paperVariants.js";
export * from "./printing.js";
export * from "./cooldown.js";
export * from "./correction.js";
export * from "./courseRole.js";
export * from "./studentWork.js";
export * from "./dayBucket.js";
export * from "./siteActivity.js";
export * from "./debrief.js";
export * from "./deadline.js";
export * from "./deviceLevels.js";
export * from "./drillCalibration.js";
export * from "./drillConfidence.js";
export * from "./drillEligibility.js";
export * from "./drillLevel.js";
export * from "./drillMastery.js";
export * from "./drillProgress.js";
export * from "./drillRating.js";
export * from "./drillRevision.js";
export * from "./drillSession.js";
export * from "./evaluationConditions.js";
export * from "./evaluationConfig.js";
export * from "./finalScore.js";
export * from "./format.js";
export * from "./grade.js";
export * from "./gradingAgreement.js";
export * from "./gradebook.js";
export * from "./groupRepo.js";
export * from "./groupSets.js";
export * from "./shuffle.js";
export * from "./health.js";
export * from "./healthAlert.js";
export * from "./identityMatch.js";
export * from "./integrityIncidents.js";
export * from "./ipAllowlist.js";
export * from "./itemList.js";
export * from "./kioskAttestation.js";
export * from "./kioskPairing.js";
export * from "./llm.js";
export * from "./locales.js";
export * from "./assist.js";
export * from "./assistScreens.js";
export * from "./assistEdits.js";
export * from "./assistWrites.js";
export * from "./maskNames.js";
export * from "./review.js";
export * from "./lockedTemplate.js";
export * from "./mcqScore.js";
// The mathjs-free vocabulary of parameterized questions (ADR-056).
export {
  FORMAT_PATTERN,
  FORMATS,
  formatStep,
  type FormatKind,
  GROUPED_BY_CHOICE,
  IDENTIFIER_SOURCE,
  isFormat,
  isVariableName,
  matchReference,
  referenceSpans,
  sameTable,
  MAX_EXPRESSION_LENGTH,
  PARAMETERIZED_TYPES,
  parseFormat,
  writeFormat,
  type Format,
} from "./parameterNames.js";
// Which `[[name]]` a draft's texts hold, read without mathjs (ADR-056, addendum of 2026-10-01).
export {
  identifiersIn,
  namesMentioned,
  referencedNames,
} from "./parameters/references.js";
export * from "./period.js";
export * from "./pollOutcome.js";
export * from "./pollTally.js";
export * from "./poolRole.js";
export * from "./catalogue.js";
export * from "./projectGrade.js";
export * from "./gradeAdjustment.js";
export * from "./projectAccept.js";
export * from "./projectRuns.js";
export * from "./projectStudent.js";
export * from "./reposOpening.js";
export * from "./deadlineReminder.js";
export * from "./criteria.js";
export * from "./checkResults.js";
export * from "./storableText.js";
export * from "./commitGraph.js";
export * from "./evidence.js";
export * from "./criteriaTable.js";
export * from "./projectReview.js";
export * from "./projectPatch.js";
export * from "./projectView.js";
export * from "./projectReconcile.js";
export * from "./webhookRedelivery.js";
export * from "./repoAccess.js";
export * from "./pseudonym.js";
export * from "./questionProgress.js";
export * from "./repoName.js";
export * from "./retake.js";
export * from "./library.js";
export * from "./reviewDispatch.js";
export * from "./roster.js";
export * from "./essayCriteria.js";
export * from "./round.js";
export * from "./schedulePreview.js";
export * from "./sebUnlockPassword.js";
export * from "./short.js";
export * from "./protectedFiles.js";
export * from "./studentIgnore.js";
export * from "./studentSearch.js";
export * from "./survey.js";
export * from "./surveyResults.js";
export * from "./surveyAnalysis.js";
export * from "./syncPreview.js";
export * from "./workspaceCollection.js";
export * from "./stats.js";
export * from "./insights.js";
export * from "./sections.js";
export * from "./templatePull.js";
export * from "./tokenScope.js";
export * from "./typedName.js";
export * from "./zone.js";
export * from "./hs256.js";
export * from "./workMode.js";
export * from "./workspaceImages.js";
// `./drillSchedule.js` is NOT re-exported: it pulls `ts-fsrs`, which the web
// bundle would then carry. The server imports `@quiz/domain/drillSchedule`.
// `./parameters.js` is NOT re-exported either, for the same reason: it pulls
// mathjs (ADR-056 §2). The server imports `@quiz/domain/parameters`; only its
// mathjs-free vocabulary, `./parameterNames.js`, is above.
// `./logic.js` (issue #459) is reached by its subpath, `@quiz/domain/logic`:
// its generic names (`evaluate`, `Value`) would crowd the barrel.

/**
 * The seeded shuffle lives in `@quiz/core/rng` (the question types need it
 * without depending on the domain) and is re-exported here so that a rule and
 * its randomness come from one import (PLAN-MVP §7.5).
 */
export { hashSeed, pick, rng, shuffle, streamSeed } from "@quiz/core/rng";
