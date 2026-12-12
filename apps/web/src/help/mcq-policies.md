# Multiple-answer scoring

A question with **one** correct answer is always scored all or nothing.
These five policies decide what a question with **several** correct answers
is worth when the student ticks only some of them.

## Three levels

Each one overrides the one above it.

- **Your preference**, in Settings — it seeds the evaluations you create, and nothing else: changing it never moves a quiz that already exists. Without one, a new evaluation starts **Proportional**.
- **The evaluation**, under its advanced options — the policy every one of its questions uses unless that question says otherwise.
- **The question** itself, "inherited" by default, free to name a policy of its own.

## The five policies

`C` is the number of correct choices, `W` the number of wrong ones, `c` how
many correct ones the student ticked and `w` how many wrong ones.

- **Exact** (all or nothing) — 1 if the ticked set is exactly the key, 0 otherwise.
- **True/false** — every choice is its own true/false question: `(c + (W - w)) / (C + W)`. Ticking nothing already scores `W / (C + W)`.
- **Distance** (discordances) — count the choices the student got the wrong way round, in either direction: `d = (C - c) + w`. No discordance scores 1, one scores 0.5, two score 0.2, three or more score 0.
- **Proportional** — `c/C - w/W`: each correct choice ticked earns `1/C`, each wrong choice ticked costs `1/W`, never below zero. Under the question, students read: "A wrong choice ticked costs part of the question's points, never below zero."
- **Ripkey** — `c/C`, cancelled to 0 by a single wrong tick. It pays a student who ticks only what they are sure of.

No policy ever goes below zero: answering is never worse than not answering.

## Negative marking

An evaluation may choose **negative marking** in place of a policy, as the
last choice of its multiple-answer scoring, under its advanced options.
It then scores **every** choice question of that evaluation the same way,
whatever policy the question names, one answer or several:

- one correct answer among `n` choices: the right one earns 1, a wrong one costs `1/(n - 1)`;
- several correct answers: `c/C - w/W`, the proportional formula, not floored — it may reach -1;
- no answer (nothing ticked, "Leave unanswered", cleared): 0.

Guessing at random is worth 0 on average, so it no longer pays. The points
of a question may be negative and are shown as such; the evaluation's total
never goes below 0. Students are told in the waiting room and on each
choice question.

The same switch covers the **categorize** questions: a card placed in the
right column earns `1/T` (T the cards that belong somewhere), a card placed in
a wrong column, or a distractor placed at all, costs `1/(T·(k - 1))` with `k`
columns, and a card left in the tray is 0.
