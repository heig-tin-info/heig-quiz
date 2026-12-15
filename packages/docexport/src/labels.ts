/**
 * The fixed words of a document (ADR-121 §4, ADR-125 §7, both amended
 * 2026-11-04): every document — the hand-out, a student's copy, and the
 * staff's key, answers and copies alike — follows the requesting reader's
 * interface language. The renderers and every hook of a type read their
 * words here, never inline, so a document has one language throughout.
 * What the platform stores as a code (a policy's name, an attempt state's
 * value, a math problem's code) is printed as stored.
 *
 * Both dictionaries are typed {@link Labels}: a word missing in one of them
 * is a compile error.
 */
export interface Labels {
  /**
   * The language these words are in (ADR-126 §7): a type's hook words the
   * fixed words of a figure or of its pseudo-code by it.
   */
  lang: Lang;
  question: string;
  statement: string;
  answerKey: string;
  explanation: string;
  yourAnswer: string;
  points: string;
  /** The unit after a number of points: `2 pt`. */
  pointsShort: string;
  /** A paper variant's name before its letter, `Variant C` (ADR-148). */
  variant: string;
  /** Before a page number in a footer, `p. 2/4`. */
  pageShort: string;
  /** The points of an answer nothing has graded yet. */
  notGraded: string;
  noAnswer: string;
  /** A person's family name, beside `firstName` (Italian: «Cognome», «Nome»). */
  name: string;
  firstName: string;
  /** Column heads of a breakdown, blank by blank. */
  blank: string;
  expected: string;
  result: string;
  right: string;
  wrong: string;
  /** What a statement tells a student before they answer. */
  severalAnswers: string;
  negativeMarking: string;
  /** A wrong tick costs within the question, never below zero (an mcq's proportional policy, ADR-154). */
  wrongTickCosts: string;
  expectNumber: string;
  expectDate: string;
  expectTime: string;
  symbols: string;
  lengthLimit: string;
  characters: string;
  /**
   * The fixed words of the `circuit` and `logic` statements (ADR-126 §7):
   * what the student may place, how the box is tested, what a logic
   * circuit declares.
   */
  circuitParts: string;
  circuitMaxParts: string;
  circuitSupplies: string;
  circuitCommonGround: string;
  circuitSeparateGround: string;
  circuitStimuli: string;
  circuitSource: string;
  circuitLoad: string;
  circuitAnalysis: string;
  circuitDc: string;
  circuitSine: string;
  circuitPulse: string;
  circuitStep: string;
  circuitOpen: string;
  circuitBias: string;
  /** A stimulus with no source: the circuit drives itself (ADR-155 §3). */
  circuitNoInput: string;
  /** A transient judged by its period and levels rather than point by point (ADR-155 §4). */
  circuitPeriodic: string;
  circuitHidden: string;
  /** The head of a stimulus's name column. */
  circuitName: string;
  schematic: string;
  logicInputs: string;
  logicOutputs: string;
  logicGates: string;
  logicMaxGates: string;
  logicVectors: string;
  /**
   * The diagram question on paper (ADR-126): the line that names its
   * notation, the caption of its starting diagram, and each notation's name.
   */
  diagramNotation: string;
  diagramStarter: string;
  diagramClass: string;
  diagramUsecase: string;
  diagramState: string;
  diagramEr: string;
  diagramFlow: string;
  diagramAutomaton: string;
  diagramGraph: string;
  diagramFree: string;
  /** A student's copy (ADR-125 §18): its summary and what an item says of itself. */
  grade: string;
  awaitingGrading: string;
  comment: string;
  bonus: string;
  notCounted: string;
  /** What stands for a statement or an answer a type cannot print. */
  notPrintable: string;
  /** A staff document (ADR-121): an answer, a comment, an attempt and its state. */
  answer: string;
  staffComment: string;
  attempt: string;
  state: string;
  stateNotStarted: string;
  stateInProgress: string;
  stateSubmitted: string;
  stateExpired: string;
  noAttempt: string;
  unreadableAnswer: string;
  /** How a choice question's policy scored an answer. */
  policy: string;
  fraction: string;
  rightTicks: string;
  wrongTicks: string;
  rightChoices: string;
  wrongChoices: string;
  negativeMarkingShort: string;
  /** A blank's answer, on the staff's reading. */
  given: string;
  /** A program's tests. */
  test: string;
  visibility: string;
  arguments: string;
  visible: string;
  hidden: string;
  passed: string;
  failed: string;
  noTests: string;
  testsPassed: string;
  compileFailed: string;
  answerMisfit: string;
  /** An essay's key. */
  rubric: string;
  criterion: string;
  weight: string;
  graderNote: string;
  /** A short answer's matching. */
  noMatch: string;
  matchedAnswer: string;
  /** A formula that could not be read. */
  notRead: string;
  /** Between a label and its value: `": "` in English, a narrow no-break space and `": "` in French. */
  colon: string;
  /**
   * A printed `blocks` question (ADR-126 §8): how to read its maps, what its
   * hidden warehouses are, the blocks it offers, its starting program, how
   * to write the program by hand. The block words are the type's own.
   */
  blocksMapLegend: string;
  blocksHiddenWarehouses: string;
  blocksAllOrNothing: string;
  blocksToolbox: string;
  blocksStarter: string;
  blocksAnswerHint: string;
  /**
   * A survey's export (ADR-153 §19): a scale's "not applicable", a choice's
   * "Other", the head of the free texts' column.
   */
  surveyNotApplicable: string;
  surveyOther: string;
  surveyText: string;
}

export const EN_LABELS: Labels = {
  lang: "en",
  question: "Question",
  statement: "Statement",
  answerKey: "Answer key",
  explanation: "Explanation",
  yourAnswer: "Your answer",
  points: "Points",
  pointsShort: "pt",
  variant: "Variant",
  pageShort: "p.",
  notGraded: "not graded",
  noAnswer: "No answer.",
  name: "Name",
  firstName: "First name",
  blank: "Blank",
  expected: "Expected",
  result: "Result",
  right: "right",
  wrong: "wrong",
  severalAnswers: "Several answers may be right.",
  negativeMarking: "A wrong answer costs points. No answer costs nothing.",
  wrongTickCosts: "A wrong choice ticked costs part of the question's points, never below zero.",
  expectNumber: "Answer with a number.",
  expectDate: "Answer with a date.",
  expectTime: "Answer with a time.",
  symbols: "Symbols",
  lengthLimit: "Length limit",
  characters: "characters",
  circuitParts: "Parts",
  circuitMaxParts: "Parts at most",
  circuitSupplies: "Supplies",
  circuitCommonGround: "in− and out− are the ground.",
  circuitSeparateGround: "in− and out− are two free nets to wire. A ground symbol names node 0.",
  circuitStimuli: "How your circuit is tested",
  circuitSource: "Source",
  circuitLoad: "Load",
  circuitAnalysis: "Analysis",
  circuitDc: "DC",
  circuitSine: "Sine",
  circuitPulse: "Pulse",
  circuitStep: "Step",
  circuitOpen: "Open output",
  circuitBias: "Bias",
  circuitNoInput: "No input",
  circuitPeriodic: "period and levels compared",
  circuitHidden: "Hidden stimuli",
  circuitName: "Name",
  schematic: "Schematic",
  logicInputs: "Inputs",
  logicOutputs: "Outputs",
  logicGates: "Gates",
  logicMaxGates: "Gates at most",
  logicVectors: "Test vectors",
  diagramNotation: "Notation",
  diagramStarter: "Starting diagram",
  diagramClass: "UML class diagram",
  diagramUsecase: "UML use case diagram",
  diagramState: "State machine",
  diagramEr: "Entity-relationship diagram",
  diagramFlow: "Flowchart",
  diagramAutomaton: "Finite automaton",
  diagramGraph: "Graph",
  diagramFree: "Free drawing",
  grade: "Grade",
  awaitingGrading: "Questions awaiting grading",
  comment: "Your teacher's comment",
  bonus: "bonus",
  notCounted: "not counted",
  notPrintable: "Not printable: read it in Quiz.",
  answer: "Answer",
  staffComment: "Comment",
  attempt: "Attempt",
  state: "State",
  stateNotStarted: "Not started",
  stateInProgress: "In progress",
  stateSubmitted: "Handed in",
  stateExpired: "Expired",
  noAttempt: "No attempt.",
  unreadableAnswer: "The stored answer cannot be read.",
  policy: "Policy",
  fraction: "Fraction",
  rightTicks: "Right ticks",
  wrongTicks: "Wrong ticks",
  rightChoices: "Right choices",
  wrongChoices: "Wrong choices",
  negativeMarkingShort: "negative marking",
  given: "Given",
  test: "Test",
  visibility: "Visibility",
  arguments: "Arguments",
  visible: "visible",
  hidden: "hidden",
  passed: "passed",
  failed: "failed",
  noTests: "No tests.",
  testsPassed: "Tests passed",
  compileFailed: "Compilation failed.",
  answerMisfit: "The answer no longer fits the question's template.",
  rubric: "Grading instructions",
  criterion: "Criterion",
  weight: "Weight",
  graderNote: "Grading prompt",
  noMatch: "No accepted answer matched.",
  matchedAnswer: "Matched accepted answer",
  notRead: "Not read",
  colon: ": ",
  blocksMapLegend: "Grey: racks. Black: the robot, its arrow pointing ahead. Dashed: the dock.",
  blocksHiddenWarehouses: "Hidden warehouses, tested at grading",
  blocksAllOrNothing: "The points only when the robot reaches the dock in every warehouse.",
  blocksToolbox: "Blocks you may use",
  blocksStarter: "Starting program",
  blocksAnswerHint: "Write the program in pseudo-code: one block a line, its body indented.",
  surveyNotApplicable: "Not applicable",
  surveyOther: "Other",
  surveyText: "Text",
};

export const FR_LABELS: Labels = {
  lang: "fr",
  question: "Question",
  statement: "Énoncé",
  answerKey: "Corrigé",
  explanation: "Explication",
  yourAnswer: "Votre réponse",
  points: "Points",
  pointsShort: "pt",
  variant: "Variante",
  pageShort: "p.",
  notGraded: "pas encore noté",
  noAnswer: "Pas de réponse.",
  name: "Nom",
  firstName: "Prénom",
  blank: "Trou",
  expected: "Attendu",
  result: "Résultat",
  right: "juste",
  wrong: "faux",
  severalAnswers: "Plusieurs réponses peuvent être justes.",
  negativeMarking: "Une réponse fausse coûte des points. Ne pas répondre ne coûte rien.",
  wrongTickCosts: "Un choix faux retire une partie des points de la question, jamais sous zéro.",
  expectNumber: "Répondez par un nombre.",
  expectDate: "Répondez par une date.",
  expectTime: "Répondez par une heure.",
  symbols: "Symboles",
  lengthLimit: "Longueur maximale",
  characters: "caractères",
  circuitParts: "Composants",
  circuitMaxParts: "Composants au maximum",
  circuitSupplies: "Alimentations",
  circuitCommonGround: "in− et out− sont la masse.",
  circuitSeparateGround: "in− et out− sont deux nœuds libres. Un symbole de masse nomme le nœud 0.",
  circuitStimuli: "Tests du circuit",
  circuitSource: "Source",
  circuitLoad: "Charge",
  circuitAnalysis: "Analyse",
  circuitDc: "Tension continue",
  circuitSine: "Sinus",
  circuitPulse: "Impulsions",
  circuitStep: "Échelon",
  circuitOpen: "Sortie ouverte",
  circuitBias: "Polarisation",
  circuitNoInput: "Sans entrée",
  circuitPeriodic: "période et niveaux comparés",
  circuitHidden: "Stimuli cachés",
  circuitName: "Nom",
  schematic: "Schéma",
  logicInputs: "Entrées",
  logicOutputs: "Sorties",
  logicGates: "Portes",
  logicMaxGates: "Portes au maximum",
  logicVectors: "Vecteurs de test",
  diagramNotation: "Notation",
  diagramStarter: "Diagramme de départ",
  diagramClass: "Diagramme de classes UML",
  diagramUsecase: "Diagramme de cas d'utilisation UML",
  diagramState: "Machine d'états",
  diagramEr: "Diagramme entité-association",
  diagramFlow: "Organigramme",
  diagramAutomaton: "Automate fini",
  diagramGraph: "Graphe",
  diagramFree: "Dessin libre",
  grade: "Note",
  awaitingGrading: "Questions en attente de correction",
  comment: "Commentaire de l'enseignant",
  bonus: "bonus",
  notCounted: "non comptée",
  notPrintable: "Non imprimable : à lire dans Quiz.",
  answer: "Réponse",
  staffComment: "Commentaire",
  attempt: "Tentative",
  state: "État",
  stateNotStarted: "Pas commencée",
  stateInProgress: "En cours",
  stateSubmitted: "Rendue",
  stateExpired: "Expirée",
  noAttempt: "Pas de tentative.",
  unreadableAnswer: "La réponse enregistrée est illisible.",
  policy: "Règle de notation",
  fraction: "Fraction",
  rightTicks: "Coches justes",
  wrongTicks: "Coches fausses",
  rightChoices: "Choix justes",
  wrongChoices: "Choix faux",
  negativeMarkingShort: "points négatifs",
  given: "Réponse donnée",
  test: "Test",
  visibility: "Visibilité",
  arguments: "Arguments",
  visible: "visible",
  hidden: "caché",
  passed: "réussi",
  failed: "échoué",
  noTests: "Aucun test.",
  testsPassed: "Tests réussis",
  compileFailed: "La compilation a échoué.",
  answerMisfit: "La réponse ne correspond plus au modèle de la question.",
  rubric: "Consignes de correction",
  criterion: "Critère",
  weight: "Poids",
  graderNote: "Prompt de correction",
  noMatch: "Aucune réponse acceptée ne correspond.",
  matchedAnswer: "Correspond à la réponse acceptée",
  notRead: "Illisible",
  blocksMapLegend: "Gris : rayonnages. Noir : le robot, sa flèche devant. Pointillés : le quai.",
  blocksHiddenWarehouses: "Entrepôts cachés, testés à la correction",
  blocksAllOrNothing: "Points attribués seulement si le robot atteint le quai dans chaque entrepôt.",
  blocksToolbox: "Blocs à disposition",
  blocksStarter: "Programme de départ",
  blocksAnswerHint: "Écrivez le programme en pseudo-code : un bloc par ligne, son contenu en retrait.",
  surveyNotApplicable: "Sans objet",
  surveyOther: "Autre",
  surveyText: "Texte",
  // A narrow no-break space before the colon, as the interface writes it.
  colon: " : ",
};

/**
 * German, a translated language (ADR-140 §2): drafted from the English, in
 * the words of the web app's German dictionary (Swiss spelling, «Sie»).
 */
export const DE_LABELS: Labels = {
  lang: "de",
  question: "Frage",
  statement: "Aufgabenstellung",
  answerKey: "Musterlösung",
  explanation: "Erklärung",
  yourAnswer: "Ihre Antwort",
  points: "Punkte",
  pointsShort: "Pkt.",
  variant: "Variante",
  pageShort: "S.",
  notGraded: "noch nicht korrigiert",
  noAnswer: "Keine Antwort.",
  name: "Name",
  firstName: "Vorname",
  blank: "Lücke",
  expected: "Erwartet",
  result: "Ergebnis",
  right: "richtig",
  wrong: "falsch",
  severalAnswers: "Mehrere Antworten können richtig sein.",
  negativeMarking: "Eine falsche Antwort kostet Punkte. Keine Antwort kostet nichts.",
  wrongTickCosts: "Eine angekreuzte falsche Option kostet einen Teil der Punkte, nie unter null.",
  expectNumber: "Antworten Sie mit einer Zahl.",
  expectDate: "Antworten Sie mit einem Datum.",
  expectTime: "Antworten Sie mit einer Uhrzeit.",
  symbols: "Symbole",
  lengthLimit: "Maximale Länge",
  characters: "Zeichen",
  circuitParts: "Bauteile",
  circuitMaxParts: "Maximale Anzahl Bauteile",
  circuitSupplies: "Versorgungen",
  circuitCommonGround: "in− und out− sind die Masse.",
  circuitSeparateGround: "in− und out− sind zwei freie Knoten. Ein Massesymbol benennt Knoten 0.",
  circuitStimuli: "So wird Ihre Schaltung getestet",
  circuitSource: "Quelle",
  circuitLoad: "Last",
  circuitAnalysis: "Analyse",
  circuitDc: "Gleichspannung",
  circuitSine: "Sinus",
  circuitPulse: "Puls",
  circuitStep: "Sprung",
  circuitOpen: "Offener Ausgang",
  circuitBias: "Arbeitspunkt",
  circuitNoInput: "Kein Eingang",
  circuitPeriodic: "Periode und Pegel verglichen",
  circuitHidden: "Verborgene Stimuli",
  circuitName: "Name",
  schematic: "Schaltplan",
  logicInputs: "Eingänge",
  logicOutputs: "Ausgänge",
  logicGates: "Gatter",
  logicMaxGates: "Maximale Anzahl Gatter",
  logicVectors: "Testvektoren",
  diagramNotation: "Notation",
  diagramStarter: "Startdiagramm",
  diagramClass: "UML-Klassendiagramm",
  diagramUsecase: "UML-Anwendungsfalldiagramm",
  diagramState: "Zustandsautomat",
  diagramEr: "Entity-Relationship-Diagramm",
  diagramFlow: "Flussdiagramm",
  diagramAutomaton: "Endlicher Automat",
  diagramGraph: "Graph",
  diagramFree: "Freies Zeichnen",
  grade: "Note",
  awaitingGrading: "Noch zu korrigierende Fragen",
  comment: "Kommentar der Lehrperson",
  bonus: "Bonus",
  notCounted: "nicht gewertet",
  notPrintable: "Nicht druckbar: in Quiz ansehen.",
  answer: "Antwort",
  staffComment: "Kommentar",
  attempt: "Versuch",
  state: "Status",
  stateNotStarted: "Nicht begonnen",
  stateInProgress: "In Bearbeitung",
  stateSubmitted: "Abgegeben",
  stateExpired: "Abgelaufen",
  noAttempt: "Kein Versuch.",
  unreadableAnswer: "Die gespeicherte Antwort ist nicht lesbar.",
  policy: "Bewertungsregel",
  fraction: "Anteil",
  rightTicks: "Richtige Kreuze",
  wrongTicks: "Falsche Kreuze",
  rightChoices: "Richtige Optionen",
  wrongChoices: "Falsche Optionen",
  negativeMarkingShort: "Minuspunkte",
  given: "Gegebene Antwort",
  test: "Test",
  visibility: "Sichtbarkeit",
  arguments: "Argumente",
  visible: "sichtbar",
  hidden: "verborgen",
  passed: "bestanden",
  failed: "nicht bestanden",
  noTests: "Keine Tests.",
  testsPassed: "Bestandene Tests",
  compileFailed: "Kompilierung fehlgeschlagen.",
  answerMisfit: "Die Antwort passt nicht mehr zum Startcode der Frage.",
  rubric: "Korrekturanweisungen",
  criterion: "Kriterium",
  weight: "Gewichtung",
  graderNote: "Korrektur-Prompt",
  noMatch: "Keine akzeptierte Antwort passt.",
  matchedAnswer: "Passende akzeptierte Antwort",
  notRead: "Nicht lesbar",
  colon: ": ",
  blocksMapLegend: "Grau: Regale. Schwarz: Roboter, Pfeil in Fahrtrichtung. Gestrichelt: Laderampe.",
  blocksHiddenWarehouses: "Verborgene Lager, bei der Korrektur getestet",
  blocksAllOrNothing: "Punkte nur, wenn der Roboter in jedem Lager die Laderampe erreicht.",
  blocksToolbox: "Verfügbare Blöcke",
  blocksStarter: "Startcode",
  blocksAnswerHint: "Schreiben Sie Pseudocode: ein Block pro Zeile, sein Inhalt eingerückt.",
  surveyNotApplicable: "Nicht zutreffend",
  surveyOther: "Andere",
  surveyText: "Text",
};

/**
 * Italian, a translated language (ADR-140 §2): drafted from the English, in
 * the words of the web app's Italian dictionary (the formal «lei», «Lei» never
 * capitalised; «correzione» for grading, never a bare «corretto»).
 */
export const IT_LABELS: Labels = {
  lang: "it",
  question: "Domanda",
  statement: "Enunciato",
  answerKey: "Soluzione",
  explanation: "Spiegazione",
  yourAnswer: "La sua risposta",
  points: "Punti",
  pointsShort: "pt",
  variant: "Variante",
  pageShort: "p.",
  notGraded: "in attesa di correzione",
  noAnswer: "Nessuna risposta.",
  name: "Cognome",
  firstName: "Nome",
  blank: "Lacuna",
  expected: "Risposta attesa",
  result: "Risultato",
  right: "corretta",
  wrong: "errata",
  severalAnswers: "Più risposte possono essere corrette.",
  negativeMarking: "Una risposta errata toglie punti. Non rispondere non toglie nulla.",
  wrongTickCosts: "Un'opzione errata selezionata costa parte dei punti, mai sotto zero.",
  expectNumber: "Rispondere con un numero.",
  expectDate: "Rispondere con una data.",
  expectTime: "Rispondere con un orario.",
  symbols: "Simboli",
  lengthLimit: "Lunghezza massima",
  characters: "caratteri",
  circuitParts: "Componenti",
  circuitMaxParts: "Numero massimo di componenti",
  circuitSupplies: "Alimentazioni",
  circuitCommonGround: "in− e out− sono la massa.",
  circuitSeparateGround: "in− e out− sono due nodi liberi. Un simbolo di massa indica il nodo 0.",
  circuitStimuli: "Come viene testato il circuito",
  circuitSource: "Sorgente",
  circuitLoad: "Carico",
  circuitAnalysis: "Analisi",
  circuitDc: "Tensione continua",
  circuitSine: "Sinusoide",
  circuitPulse: "Impulsi",
  circuitStep: "Gradino",
  circuitOpen: "Uscita a vuoto",
  circuitBias: "Polarizzazione",
  circuitNoInput: "Nessun ingresso",
  circuitPeriodic: "periodo e livelli confrontati",
  circuitHidden: "Stimoli nascosti",
  circuitName: "Nome",
  schematic: "Schema",
  logicInputs: "Ingressi",
  logicOutputs: "Uscite",
  logicGates: "Porte logiche",
  logicMaxGates: "Numero massimo di porte",
  logicVectors: "Vettori di test",
  diagramNotation: "Notazione",
  diagramStarter: "Diagramma di partenza",
  diagramClass: "Diagramma delle classi UML",
  diagramUsecase: "Diagramma dei casi d'uso UML",
  diagramState: "Macchina a stati",
  diagramEr: "Diagramma entità-relazione",
  diagramFlow: "Diagramma di flusso",
  diagramAutomaton: "Automa finito",
  diagramGraph: "Grafo",
  diagramFree: "Disegno libero",
  grade: "Nota",
  awaitingGrading: "Domande in attesa di correzione",
  comment: "Commento del team docente",
  bonus: "bonus",
  notCounted: "non conteggiata",
  notPrintable: "Non stampabile: da leggere in Quiz.",
  answer: "Risposta",
  staffComment: "Commento",
  attempt: "Tentativo",
  state: "Stato",
  stateNotStarted: "Non iniziato",
  stateInProgress: "In corso",
  stateSubmitted: "Consegnato",
  stateExpired: "Scaduto",
  noAttempt: "Nessun tentativo.",
  unreadableAnswer: "La risposta registrata è illeggibile.",
  policy: "Regola di valutazione",
  fraction: "Frazione",
  rightTicks: "Crocette corrette",
  wrongTicks: "Crocette errate",
  rightChoices: "Opzioni corrette",
  wrongChoices: "Opzioni errate",
  negativeMarkingShort: "punti negativi",
  given: "Risposta data",
  test: "Test",
  visibility: "Visibilità",
  arguments: "Argomenti",
  visible: "visibile",
  hidden: "nascosto",
  passed: "superato",
  failed: "non superato",
  noTests: "Nessun test.",
  testsPassed: "Test superati",
  compileFailed: "Compilazione non riuscita.",
  answerMisfit: "La risposta non corrisponde più al codice di partenza della domanda.",
  rubric: "Istruzioni di correzione",
  criterion: "Criterio",
  weight: "Peso",
  graderNote: "Prompt di correzione",
  noMatch: "Nessuna risposta accettata corrisponde.",
  matchedAnswer: "Corrisponde alla risposta accettata",
  notRead: "Illeggibile",
  colon: ": ",
  blocksMapLegend: "Grigio: scaffali. Nero: il robot, freccia in avanti. Tratteggiato: la banchina.",
  blocksHiddenWarehouses: "Magazzini nascosti, testati alla correzione",
  blocksAllOrNothing: "Punti solo se il robot raggiunge la banchina in ogni magazzino.",
  blocksToolbox: "Blocchi disponibili",
  blocksStarter: "Programma di partenza",
  blocksAnswerHint: "Scrivere il programma in pseudocodice: un blocco per riga, il corpo rientrato.",
  surveyNotApplicable: "Non pertinente",
  surveyOther: "Altro",
  surveyText: "Testo",
};

/**
 * The languages a document is worded in: the interface languages, `LOCALES`
 * of `@quiz/domain`, which this package sits below and cannot import. The
 * API hands it a `Locale`, so a language added there is a compile error
 * there until it is added here, with its labels (ADR-140).
 */
export const LANGS = ["en", "fr", "de", "it"] as const;
export type Lang = (typeof LANGS)[number];

/** The words of each language, as a document's `lang` picks them. */
export const LABELS: Readonly<Record<Lang, Labels>> = { en: EN_LABELS, fr: FR_LABELS, de: DE_LABELS, it: IT_LABELS };

/** `Label: value`, with the language's own colon. */
export const labelled = (labels: Labels, label: string, value: string): string => `${label}${labels.colon}${value}`;
