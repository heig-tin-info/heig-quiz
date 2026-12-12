# ADR-154 — Proportional scoring by default for multiple-answer questions, and the student told

## Status

Accepted (2026-12-12, product owner, issue #1256); item 5 was added at
implementation and reported to the product owner (2026-12-12). No migration.

Scope: the default of the MCQ policy hierarchy (`DEFAULT_MCQ_SCORE_POLICY`,
`@quiz/domain/mcqScore`) and what `toStudent` of `mcq` tells a student about
it.

Relations: amends [ADR-026](ADR-026-points-negatifs-par-evaluation.md) §4
(the student view of `mcq` gains a second flag); the hierarchy itself is
docs/spec/04 §4.4.

## Context

A multiple-answer question inheriting its policy was scored all or nothing
unless someone chose otherwise: the teacher's preference in Settings, then the
evaluation's own `mcqPolicy`, seeded from it, then the question's own policy.
Ticking two of three right choices and no wrong one earned nothing (#1256). A
teacher asked for partial credit by default, all or nothing remaining a choice.

The policy was kept from the student on purpose (ADR-026 §4): knowing it
tells whether guessing costs anything. All or nothing needed no warning
because a wrong tick costs nothing that the missing right one did not already
cost. Under `symmetric` a wrong tick takes points away within the question,
which a student must know before answering.

## Decision

1. `DEFAULT_MCQ_SCORE_POLICY`, and with it the wire's `DEFAULT_MCQ_POLICY`,
   becomes `symmetric`: +1/C per correct tick, −1/W per wrong tick, floored
   at 0. It is what a teacher without a preference seeds a NEW evaluation or
   template with (`preferredMcqPolicy`), and what the Try panel, which has no
   evaluation, resolves an `inherit` question to: the global default, not the
   teacher's preference. A `single` question stays all or nothing.
2. No stored grade moves. An evaluation stores its policy (`mcq_policy`, NOT
   NULL) and every grader of it (the grading pass, a regrade, a retake, the
   drill, practice, the teacher's preview, the immediate feedback) receives
   it through `gradeDefaults(row)`. Every insert of an evaluation writes the
   policy explicitly, so the column's database default (`all_or_nothing`)
   stays as it is and no migration runs.
3. On screen the policy is called "Proportional" / « Proportionnelle »; the
   stored identifier stays `symmetric` (glossary, docs/spec/01 §1.5).
4. The student is told. `McqStudent`, the student view of the question
   before answering, gains one flag, `wrongTickCosts: true`, and never the
   policy's name. It is set when the view is built for an
   evaluation (`StudentView.defaults` present), the evaluation is scored (not
   a poll: `gradeDefaults` hands `mcq.scored`), negative marking is off (it
   has its own line and takes precedence), and the RESOLVED policy is
   `symmetric` (`wrongTickCostsOf`), which excludes a `single` question. It
   reads the mode and the policies only, never the key: hiding the line when
   there is no distractor would tell the student so. The line shows wherever
   the student view is rendered: the player, the drill, the teacher's preview,
   the review and the paper statement; not in the waiting room, nor in the
   announced conditions. Under a graded answer, the review follows the rule
   that scored it (`details`), not the evaluation's current setting: a policy
   patched after grading, or a manual override, shows no line it did not
   apply.
5. The editor stops pinning a question's policy to `all_or_nothing` when its
   key drops to one choice: a `single` question is scored all or nothing
   whatever it says, and the pin made every question typed with one key first
   keep "all or nothing" once a second key was ticked, past the evaluation's
   policy.

## Consequences

- A teacher without a preference gets partial credit on the next evaluation
  they create; existing evaluations, templates and their instances keep the
  policy they stored. A template instantiated later copies the template's own
  policy, not the default.
- A view built for no evaluation (the Try panel, a pool's question preview)
  states no rule before answering: the question shows no line. The review of
  a try, like any review, follows the rule that graded it (`details.policy`),
  so a try graded under the default shows the line there. A poll's views
  state none either (`mcq.scored` is false).
- The student view before answering never names the policy; the feedback
  after grading already carried the resolved policy in `details.policy`
  (`studentDetails`), which this record does not change.
- Known limit: under `ripkey`, `discordance` and `true_false` a wrong tick also
  costs within the question, and the student is still not told. Only
  `symmetric` gets a line.
- Questions already stored with an explicit `all_or_nothing` policy (pinned by
  the editor before item 5) keep it: nothing rewrites a stored question.
- The leak test of `mcq` (docs/spec/05 §5.7) covers the flag: forbidden keys,
  every policy name searched for, and the same flag for two keys of the same
  resolved policy.

## Alternatives considered

- Change the database default and backfill evaluations. Rejected: it would
  move grades already given and released.
- Resolve an absent `defaults` to the default and show the line in the Try
  panel too. Rejected: a view built without an evaluation must not state an
  evaluation's rule, so the line fails closed: it appears only when an
  evaluation's defaults say it applies.
- Publish the policy's name to the student. Rejected: ADR-026 §4 keeps the
  name home; one flag says what the student needs, nothing more.
- Tell the student under every policy where a wrong tick costs. Deferred: the
  decision covers the default only (see Consequences).
