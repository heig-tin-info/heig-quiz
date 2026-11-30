import {
  CategorizePolicy,
  categorizePolicyOf,
  McqPolicy,
  negativeMarkingOf,
  retakesOf,
  type EvaluationSettings,
  type FeedbackPolicy,
  type ProvidedDocument,
} from "@quiz/contracts";
import {
  allowedFeedbackWhen,
  CALCULATOR_MODES,
  calculatorAllowedFor,
  calculatorOn,
  clockChoiceOf,
  liveLobbies,
  negativeMarkingAllowedFor,
  negativeMarkingOn,
  NOTEPAD_MODES,
  notepadAllowedFor,
  notepadOn,
  partialRetakesOn,
  providedDocumentsAllowedFor,
  trustedClientsAllowedFor,
} from "@quiz/domain";

import type { ReactNode } from "react";

import { usePublicConfig } from "../api";
import type { Dict } from "../i18n";
import { useT } from "../i18n";
import { Disclosure, Section, Segmented, Select, SettingRow, Switch } from "../ui";
import { EvaluationDevices } from "./AllowedDevices";
import { ContestationSetting } from "./ContestationSetting";
import { DocumentsSetting } from "./DocumentsSetting";
import { MakeupLeakNote } from "./audience";
import type { ConfigPatch, ConfigView } from "./editTarget";

/** The choice of the multiple-answer select that stands for negative marking. */
const NEGATIVE = "negative";

/**
 * Everything docs/spec/08 §8.2 puts under "Options avancées": the
 * settings a teacher who knows what they want reaches for, and which a novice
 * must never have to read to run their first quiz.
 *
 * Folded by default and not persisted (`Disclosure`): a header row that names
 * what is inside, so the teacher who wants one of these settings knows which
 * card to open without opening it.
 *
 * It reads and writes the configuration an evaluation and a template share
 * (`ConfigView`, `ConfigPatch`).
 */
export function AdvancedDisclosure({
  config,
  patch,
  disabled,
  feedbackDisabled,
  holdsCategorize = false,
  feedbackExtra,
  windowSet = false,
  documents,
  participants,
  openMakeups = [],
}: {
  config: ConfigView;
  patch: ConfigPatch;
  /** The structural settings: frozen by an attempt, or by the run (#86). */
  disabled: boolean;
  /**
   * The feedback policy, as `isConfigFieldWritable` says: it outlives an
   * attempt (it may change until the release) and the run too, so a forgotten
   * answer key can be hidden mid-exam (#86).
   */
  feedbackDisabled: boolean;
  /**
   * The item list holds a `categorize` question: only then is its policy
   * row shown (docs/spec/08, a setting nobody needs is a setting nobody
   * reads). A poll never holds one.
   */
  holdsCategorize?: boolean;
  /**
   * Rows of the feedback group that only a run has and that save through
   * their own writer, not `patch` (an evaluation's "Allow drill", editable
   * until the release): a template has none.
   */
  feedbackExtra?: ReactNode;
  /** A release stored the contestation window's closing instant: its row is locked (ADR-139). */
  windowSet?: boolean;
  /** ADR-144 §7: the course whose library is offered, and the selection in its order. */
  documents: { courseId: string; selected: readonly ProvidedDocument[] };
  /**
   * ADR-152: an exam's "Students concerned", its own writer (`AudienceSetting`);
   * a template, an exercise and a poll have none.
   */
  participants?: ReactNode;
  /** ADR-152 §4: the exam's make-ups still to be sat with its questions: the key's switch warns of them. */
  openMakeups?: readonly { title: string }[];
}) {
  const t = useT();
  const { settings, feedbackPolicy, mode, mcqPolicy } = config;
  // ADR-051: the kiosk path exists on this platform (`KIOSK_ATTESTATION`).
  const kioskOffered = usePublicConfig().data?.kiosk != null;

  const set = (next: Partial<EvaluationSettings>) => patch.mutate({ settings: next });
  const feedback = (next: Partial<FeedbackPolicy>) => patch.mutate({ feedbackPolicy: next });
  const clock = clockChoiceOf(settings);
  const calculator = calculatorOn(mode, settings.calculator);
  const notepad = notepadOn(mode, settings.notepad);
  // ADR-091: a retake of the questions to review needs free navigation, so
  // the navigation stays put while it is on (`422 retake_scope_navigation`).
  const partialRetake = partialRetakesOn(mode, retakesOf(settings));
  // ADR-026: negative marking replaces both policies below, so it is one
  // more choice of the multiple-answer select rather than a switch beside
  // it. The wire keeps two fields: the choice writes `negativeMarking` and
  // leaves the stored policy alone, so choosing a policy again restores it.
  const negativeOffered = negativeMarkingAllowedFor(mode);
  const negative = negativeMarkingOn(mode, negativeMarkingOf(settings));
  const scoring: McqPolicy | typeof NEGATIVE = negative ? NEGATIVE : mcqPolicy;
  const chooseScoring = (value: string) => {
    if (value === NEGATIVE) set({ negativeMarking: true });
    else patch.mutate({ mcqPolicy: value as McqPolicy, ...(negative ? { settings: { negativeMarking: false } } : {}) });
  };

  return (
    <Disclosure title={t("eval.advanced")} desc={t("eval.advanced.desc")}>
      {participants ? (
        <Section title={t("eval.adv.participants")} className="py-3" divided>
          {participants}
        </Section>
      ) : null}

      <Section title={t("eval.adv.flow")} className="py-3" divided>
        <SettingRow
          title={t("eval.navigation")}
          desc={
            partialRetake
              ? `${t(`eval.navigation.desc.${settings.navigation}` as keyof Dict)} ${t("eval.navigation.partialRetake")}`
              : t(`eval.navigation.desc.${settings.navigation}` as keyof Dict)
          }
        >
          <Segmented
            name="navigation"
            value={settings.navigation}
            disabled={disabled || partialRetake}
            onChange={(navigation) => set({ navigation })}
            options={[
              { value: "free", label: t("eval.navigation.free") },
              { value: "forward_only", label: t("eval.navigation.forward_only") },
              { value: "milestones", label: t("eval.navigation.milestones") },
            ]}
          />
        </SettingRow>

        {/* ADR-086: a Live evaluation's waiting room; a Scheduled one has
            none, its mode says so. */}
        {clock.mode === "live" ? (
          <SettingRow
            title={t("eval.lobby")}
            desc={t(`eval.lobby.desc.${settings.lobby}` as keyof Dict)}
          >
            <Segmented
              name="lobby"
              value={settings.lobby}
              disabled={disabled}
              onChange={(lobby) => {
                patch.mutate({ settings: { lobby } });
              }}
              options={liveLobbies(clock.limited).map((value) => ({
                value,
                label: t(`eval.lobby.${value}`),
              }))}
            />
          </SettingRow>
        ) : null}

        <SettingRow title={t("eval.shuffleItems")} desc={t("eval.shuffleItems.desc")}>
          <Switch
            checked={settings.shuffleItems}
            disabled={disabled}
            label={t("eval.shuffleItems")}
            onChange={(shuffleItems) => set({ shuffleItems })}
          />
        </SettingRow>
        <SettingRow title={t("eval.shuffleChoices")} desc={t("eval.shuffleChoices.desc")}>
          <Switch
            checked={settings.shuffleChoices}
            disabled={disabled}
            label={t("eval.shuffleChoices")}
            onChange={(shuffleChoices) => set({ shuffleChoices })}
          />
        </SettingRow>
      </Section>

      <Section title={t("eval.adv.security")} className="py-3" divided>
        <SettingRow title={t("eval.logVisibility")} desc={t("eval.logVisibility.desc")}>
          <Switch
            checked={settings.logVisibility}
            disabled={disabled}
            label={t("eval.logVisibility")}
            onChange={(logVisibility) => set({ logVisibility })}
          />
        </SettingRow>
        <SettingRow title={t("eval.requireFullscreen")} desc={t("eval.requireFullscreen.desc")}>
          <Switch
            checked={settings.requireFullscreen}
            disabled={disabled}
            label={t("eval.requireFullscreen")}
            onChange={(requireFullscreen) => set({ requireFullscreen })}
          />
        </SettingRow>

        {/* ADR-027, ADR-051 §2: where an exam may be sat — its two trusted
            clients, chosen as one. */}
        {trustedClientsAllowedFor(mode) ? (
          <EvaluationDevices settings={settings} kioskOffered={kioskOffered} disabled={disabled} onChange={set} />
        ) : null}
      </Section>

      {/* The aids share one rule: a poll provides none (ADR-069, ADR-090, ADR-144). */}
      {calculatorAllowedFor(mode) ? (
        <Section title={t("eval.adv.aids")} className="py-3" divided>
          {/* ADR-069: the calculator the student's screen provides. A poll has
              nothing to compute. */}
          {calculatorAllowedFor(mode) ? (
            <SettingRow title={t("eval.calculator")} desc={t(`eval.calculator.desc.${calculator}`)}>
              <Segmented
                name="calculator"
                label={t("eval.calculator")}
                value={calculator}
                disabled={disabled}
                onChange={(calculator) => set({ calculator })}
                options={CALCULATOR_MODES.map((value) => ({
                  value,
                  label: t(`eval.calculator.${value}`),
                }))}
              />
            </SettingRow>
          ) : null}
          {/* ADR-090: its sibling, the notepad — on the same modes. */}
          {notepadAllowedFor(mode) ? (
            <SettingRow title={t("eval.notepad")} desc={t(`eval.notepad.desc.${notepad}`)}>
              <Segmented
                name="notepad"
                label={t("eval.notepad")}
                value={notepad}
                disabled={disabled}
                onChange={(notepad) => set({ notepad })}
                options={NOTEPAD_MODES.map((value) => ({
                  value,
                  label: t(`eval.notepad.${value}`),
                }))}
              />
            </SettingRow>
          ) : null}
          {/* ADR-144 §7: the course's documents it provides — on the same modes. */}
          {providedDocumentsAllowedFor(mode) ? (
            <DocumentsSetting courseId={documents.courseId} selected={documents.selected} patch={patch} disabled={disabled} />
          ) : null}
        </Section>
      ) : null}

      <Section title={t("eval.adv.feedback")} className="py-3" divided>
        {/* ADR-124: an exercise has no feedback choice — each student sees
            the whole correction once handed in; the row says so, without a
            control. F-EVAL-11: `immediate` is hidden, not disabled, for an
            exam, and the row says why. */}
        {mode === "exercise" ? (
          <SettingRow title={t("eval.feedback")} desc={t("eval.feedback.exercise")} />
        ) : (
          <>
            <SettingRow
              title={t("eval.feedback")}
              desc={
                <>
                  {t(`eval.feedback.desc.${feedbackPolicy.when}` as keyof Dict)}
                  {mode === "exam" ? (
                    <span className="mt-0.5 block text-fg-faint">{t("eval.feedback.inClassHint")}</span>
                  ) : null}
                </>
              }
            >
              <Segmented
                name="feedback"
                value={feedbackPolicy.when}
                disabled={feedbackDisabled}
                onChange={(when) => feedback({ when })}
                options={allowedFeedbackWhen({ mode, lobby: settings.lobby }).map((when) => ({
                  value: when,
                  label: t(`eval.feedback.${when}` as keyof Dict),
                }))}
              />
            </SettingRow>
            <SettingRow
              title={t("eval.feedback.showKey")}
              desc={
                <>
                  {t("eval.feedback.showKey.desc")}
                  <MakeupLeakNote makeups={openMakeups} className="mt-1" />
                </>
              }
            >
              <Switch
                checked={feedbackPolicy.showKey}
                disabled={feedbackDisabled}
                label={t("eval.feedback.showKey")}
                onChange={(showKey) => feedback({ showKey })}
              />
            </SettingRow>
            <SettingRow title={t("eval.feedback.showExplanation")} desc={t("eval.feedback.showExplanation.desc")}>
              <Switch
                checked={feedbackPolicy.showExplanation}
                disabled={feedbackDisabled}
                label={t("eval.feedback.showExplanation")}
                onChange={(showExplanation) => feedback({ showExplanation })}
              />
            </SettingRow>
            {/* ADR-139: an exam's results may be contested, never an
                exercise's nor a poll's; nothing to contest under `none`. */}
            {mode === "exam" && feedbackPolicy.when !== "none" ? (
              <ContestationSetting
                policy={feedbackPolicy}
                disabled={feedbackDisabled}
                windowSet={windowSet}
                onChange={(contestationDays) => feedback({ contestationDays })}
              />
            ) : null}
          </>
        )}

        {/* docs/04 §4.4: what every mcq item of this evaluation that says
            "inherited" is scored with. A question that names its own policy
            overrides it, and a single-answer question is always all or
            nothing. Frozen once an attempt exists, like the rest of what
            decides a score. */}
        <SettingRow
          title={t("mcq.policy.title")}
          desc={negative ? t("eval.negativeMarking.desc") : t(`mcq.policy.desc.${mcqPolicy}` as keyof Dict)}
          help="mcq-policies"
        >
          <Select
            value={scoring}
            disabled={disabled}
            size="sm"
            width="w-52"
            aria-label={t("mcq.policy.title")}
            onChange={(e) => chooseScoring(e.target.value)}
          >
            {McqPolicy.options.map((policy) => (
              <option key={policy} value={policy}>
                {t(`mcq.policy.${policy}` as keyof Dict)}
              </option>
            ))}
            {/* For the whole evaluation, never per question; a poll has no
                score to penalise. */}
            {negativeOffered ? <option value={NEGATIVE}>{t("eval.negativeMarking")}</option> : null}
          </Select>
        </SettingRow>

        {/* ADR-036: the same, for the categorize items that say "inherited",
            shown only while the evaluation holds one — and not while negative
            marking, which replaces it too, is chosen above. */}
        {holdsCategorize && !negative ? (
          <SettingRow
            title={t("eval.categorizePolicy")}
            desc={t(`eval.categorizePolicy.desc.${categorizePolicyOf(settings)}`)}
          >
            <Segmented
              name="categorizePolicy"
              label={t("eval.categorizePolicy")}
              value={categorizePolicyOf(settings)}
              disabled={disabled}
              onChange={(categorizePolicy) => set({ categorizePolicy })}
              options={CategorizePolicy.options.map((policy) => ({
                value: policy,
                label: t(`eval.categorizePolicy.${policy}`),
              }))}
            />
          </SettingRow>
        ) : null}

        {feedbackExtra}
      </Section>
    </Disclosure>
  );
}
