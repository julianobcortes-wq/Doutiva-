import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, Stethoscope, XCircle } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { registrarEvento } from "@/components/visit-tracker";
import { MAP_INTERVIEW_QUESTIONS } from "@/lib/brain/map-interview";
import { gradeTrialCase } from "@/lib/trial-cases.functions";
import type { TrialCasePublic } from "@/lib/trial-cases";

export const TRIAL_STORAGE_KEY = "dtv_trial";

/**
 * O leitor de markdown é pesado e só serve à nota de ensino, usada quando a opção correta não tem
 * justificativa própria. Carregado sob demanda para não atrasar a abertura da página.
 */
const LessonMarkdown = lazy(() =>
  import("@/components/lesson-markdown").then((m) => ({ default: m.LessonMarkdown })),
);

export type TrialConfidence = "sei" | "acho" | "nao_sei";

export type TrialAnswer = {
  caseKey: string;
  theme: string;
  option: number;
  confidence?: TrialConfidence;
  correct: boolean;
  correctOption: number;
  explanation: string;
  /** A nota de ensino (markdown) só é usada quando a opção correta não tem justificativa própria. */
  explanationIsMarkdown?: boolean;
  pickedRationale?: string;
};

export type StoredTrialState = {
  version: 1;
  open: boolean;
  index: number;
  showResult: boolean;
  answers: TrialAnswer[];
};

const CONFIDENCE_OPTIONS: readonly { value: TrialConfidence; label: string }[] = [
  { value: "sei", label: "Sei" },
  { value: "acho", label: "Acho" },
  { value: "nao_sei", label: "Não sei" },
];

export function emptyTrialState(): StoredTrialState {
  return { version: 1, open: false, index: 0, showResult: false, answers: [] };
}

export function readStoredTrialState(): StoredTrialState {
  if (typeof window === "undefined") return emptyTrialState();
  try {
    const raw = window.sessionStorage.getItem(TRIAL_STORAGE_KEY);
    if (!raw) return emptyTrialState();
    const parsed = JSON.parse(raw) as Partial<StoredTrialState>;
    if (parsed.version !== 1 || !Array.isArray(parsed.answers)) return emptyTrialState();
    const answers = parsed.answers.filter(
      (a): a is TrialAnswer =>
        Boolean(a) &&
        typeof a.caseKey === "string" &&
        typeof a.theme === "string" &&
        typeof a.option === "number" &&
        typeof a.correct === "boolean" &&
        typeof a.correctOption === "number" &&
        typeof a.explanation === "string" &&
        (a.explanationIsMarkdown === undefined || typeof a.explanationIsMarkdown === "boolean") &&
        (a.pickedRationale === undefined || typeof a.pickedRationale === "string"),
    );
    return {
      version: 1,
      open: Boolean(parsed.open),
      index: typeof parsed.index === "number" && parsed.index >= 0 ? parsed.index : 0,
      showResult: Boolean(parsed.showResult),
      answers,
    };
  } catch {
    return emptyTrialState();
  }
}

export function writeStoredTrialState(state: StoredTrialState) {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(TRIAL_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // sessionStorage unavailable (private mode): keep state in memory only
  }
}

/** True when the physician answered correctly and did not mark "Não sei". */
export function isThemeMastered(answer: Pick<TrialAnswer, "correct" | "confidence">): boolean {
  return answer.correct && answer.confidence !== "nao_sei";
}

function scrollBehavior(): ScrollBehavior {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "auto";
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}

type TrialResultProps = {
  cases: readonly TrialCasePublic[];
  answers: readonly TrialAnswer[];
};

/** O primeiro mapa: um tema por caso, com "Domina" ou "Lacuna". */
export function TrialResult({ cases, answers }: TrialResultProps) {
  return (
    <div className="rounded-sm border border-border/70 bg-card/60 p-5 md:p-7">
      <p className="text-[10px] uppercase tracking-[0.25em] text-gold">Amostra concluída</p>
      <h2 className="mt-1.5 font-serif text-2xl sm:text-3xl">Seu primeiro mapa</h2>

      <ul className="mt-4 divide-y divide-border/60 rounded-sm border border-border/60 bg-background/50">
        {cases.map((item) => {
          const answer = answers.find((a) => a.caseKey === item.key);
          const domina = answer ? isThemeMastered(answer) : false;
          return (
            <li
              key={item.key}
              className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm"
            >
              <span className="min-w-0 font-medium text-foreground">{item.theme}</span>
              <span
                className={`shrink-0 rounded-sm border px-2 py-0.5 text-[11px] font-medium uppercase tracking-[0.12em] ${
                  domina
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "border-rose-500/35 bg-rose-500/10 text-rose-800 dark:text-rose-200"
                }`}
              >
                {domina ? "Domina" : "Lacuna"}
              </span>
            </li>
          );
        })}
      </ul>

      <p className="mt-3.5 text-sm leading-relaxed text-muted-foreground">
        Isto é uma amostra. O diagnóstico completo, com {MAP_INTERVIEW_QUESTIONS} perguntas
        clínicas, monta a sua trilha.
      </p>
    </div>
  );
}

type TrialQuizProps = {
  cases: readonly TrialCasePublic[];
  state: StoredTrialState;
  onStateChange: (next: StoredTrialState) => void;
  /** Busca os casos de novo (usado quando a correção falha). */
  onReload: () => void;
  /** Volta para a página inicial sem perder as respostas já dadas. */
  onExit: () => void;
};

export function TrialQuiz({ cases, state, onStateChange, onReload, onExit }: TrialQuizProps) {
  const submitGrade = useServerFn(gradeTrialCase);
  const [confidence, setConfidence] = useState<TrialConfidence | undefined>(undefined);
  const [grading, setGrading] = useState(false);
  const [gradeError, setGradeError] = useState<string | null>(null);

  const cardRef = useRef<HTMLDivElement | null>(null);
  const feedbackRef = useRef<HTMLDivElement | null>(null);
  const justAnswered = useRef(false);
  const shownIndex = useRef(state.index);

  // Cada caso novo começa do topo do cartão, não do meio do texto.
  useEffect(() => {
    if (shownIndex.current === state.index) return;
    shownIndex.current = state.index;
    cardRef.current?.scrollIntoView({ block: "start" });
  }, [state.index]);

  // Depois de responder, a correção aparece abaixo das opções: traz ela para a tela.
  useEffect(() => {
    if (!justAnswered.current || !feedbackRef.current) return;
    justAnswered.current = false;
    feedbackRef.current.scrollIntoView({ behavior: scrollBehavior(), block: "nearest" });
  });

  if (cases.length === 0) return null;

  // O mapa (resultado) é desenhado pela página, com o componente TrialResult.
  if (state.showResult) return null;

  const safeIndex = Math.min(state.index, cases.length - 1);
  const current = cases[safeIndex];
  const currentAnswer = state.answers.find((a) => a.caseKey === current.key) ?? null;
  const isLastCase = safeIndex === cases.length - 1;

  async function handleOptionClick(optionIndex: number) {
    if (grading || currentAnswer) return;
    setGradeError(null);
    setGrading(true);
    try {
      const result = await submitGrade({
        data: {
          caseKey: current.key,
          option: optionIndex,
        },
      });

      const nextAnswer: TrialAnswer = {
        caseKey: current.key,
        theme: current.theme,
        option: optionIndex,
        confidence,
        correct: result.correct,
        correctOption: result.correctOption,
        explanation: result.explanation,
        explanationIsMarkdown: result.explanationIsMarkdown || undefined,
        pickedRationale: result.pickedRationale || undefined,
      };

      const filtered = state.answers.filter((a) => a.caseKey !== current.key);
      const nextState: StoredTrialState = {
        ...state,
        open: true,
        index: safeIndex,
        answers: [...filtered, nextAnswer],
      };
      justAnswered.current = true;
      onStateChange(nextState);

      const stepEvent =
        safeIndex === 0 ? "teste_caso1" : safeIndex === 1 ? "teste_caso2" : "teste_caso3";
      registrarEvento(stepEvent);
    } catch {
      setGradeError("Não foi possível corrigir este caso agora.");
    } finally {
      setGrading(false);
    }
  }

  function handleNext() {
    setConfidence(undefined);
    setGradeError(null);
    if (isLastCase) {
      registrarEvento("teste_resultado");
      onStateChange({
        ...state,
        open: true,
        showResult: true,
      });
      return;
    }
    onStateChange({
      ...state,
      open: true,
      index: safeIndex + 1,
    });
  }

  return (
    <div>
      <div
        ref={cardRef}
        className="scroll-mt-4 rounded-sm border border-border/70 bg-card/60 p-5 md:p-7"
      >
        <p className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
          Caso {safeIndex + 1} de {cases.length}
        </p>

        <div className="mt-2 grid grid-cols-3 gap-1.5" aria-hidden="true">
          {cases.map((item, idx) => (
            <span
              key={item.key}
              className={`h-1 rounded-full ${idx <= safeIndex ? "bg-gold" : "bg-secondary"}`}
            />
          ))}
        </div>

        <p className="mt-3.5 flex items-start gap-1.5 text-[10px] uppercase leading-relaxed tracking-[0.2em] text-gold">
          <Stethoscope className="mt-px h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0">{current.theme}</span>
        </p>

        <div className="mt-2.5 space-y-3">
          <h2 className="font-serif text-xl leading-snug sm:text-2xl">{current.caseData.title}</h2>
          <p className="text-sm leading-relaxed text-foreground/90">{current.caseData.vignette}</p>

          {current.caseData.data.length > 0 && (
            <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-sm border border-border/60 bg-border/60 sm:grid-cols-3">
              {current.caseData.data.map((d) => (
                <div key={d.label} className="min-w-0 bg-background/80 p-2.5">
                  <dt className="break-words text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
                    {d.label}
                  </dt>
                  <dd className="mt-0.5 break-words text-xs font-medium tabular-nums text-foreground">
                    {d.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>

        <div className="mt-5">
          <p className="text-sm font-medium leading-snug text-foreground">
            {current.caseData.question}
          </p>

          {!currentAnswer && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11px] text-muted-foreground">Quão seguro você está?</span>
              {CONFIDENCE_OPTIONS.map((opt) => {
                const active = confidence === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setConfidence(active ? undefined : opt.value)}
                    aria-pressed={active}
                    className={`rounded-sm border px-2.5 py-1 text-xs transition ${
                      active
                        ? "border-gold/70 bg-gold/15 text-foreground"
                        : "border-border/60 text-muted-foreground hover:border-border hover:text-foreground"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          )}

          <div className="mt-3.5 space-y-2.5">
            {current.caseData.options.map((opt, idx) => {
              const answered = currentAnswer !== null;
              const isPicked = answered && currentAnswer.option === idx;
              const isCorrectOpt = answered && currentAnswer.correctOption === idx;
              return (
                <button
                  key={idx}
                  type="button"
                  disabled={answered || grading}
                  onClick={() => void handleOptionClick(idx)}
                  className={`w-full rounded-sm border p-3.5 text-left transition ${
                    !answered
                      ? "border-border/70 bg-background/40 hover:border-gold/60 hover:bg-gold/5"
                      : isCorrectOpt
                        ? "border-emerald-500/60 bg-emerald-500/10"
                        : isPicked
                          ? "border-destructive/60 bg-destructive/10"
                          : "border-border/40 opacity-55"
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <span className="mt-0.5 text-xs font-medium text-gold">
                      {String.fromCharCode(65 + idx)}
                    </span>
                    <span className="min-w-0 flex-1 text-sm leading-snug text-foreground">
                      {opt.label}
                    </span>
                    {answered && isCorrectOpt && (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                    )}
                    {answered && isPicked && !isCorrectOpt && (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {grading && (
            <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Conferindo conduta…
            </p>
          )}

          {gradeError && (
            <p role="alert" className="mt-3 text-xs text-destructive">
              {gradeError} Toque na opção de novo ou{" "}
              <button
                type="button"
                onClick={() => {
                  setGradeError(null);
                  onReload();
                }}
                className="font-medium underline underline-offset-4"
              >
                recarregue os casos
              </button>
              .
            </p>
          )}

          {currentAnswer && (
            <div
              ref={feedbackRef}
              className="mt-4 scroll-mb-24 space-y-3 rounded-sm border border-gold/35 bg-gold/5 p-4"
            >
              <p className="text-xs font-medium uppercase tracking-[0.18em]">
                {currentAnswer.correct ? (
                  <span className="text-emerald-600 dark:text-emerald-400">Conduta correta</span>
                ) : (
                  <span className="text-amber-600 dark:text-amber-300">Revise o raciocínio</span>
                )}
              </p>

              {!currentAnswer.correct && currentAnswer.pickedRationale && (
                <div>
                  <p className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
                    Sua escolha
                  </p>
                  <p className="mt-1 text-sm leading-relaxed text-foreground/90">
                    {currentAnswer.pickedRationale}
                  </p>
                </div>
              )}

              {currentAnswer.explanation && (
                <div>
                  {!currentAnswer.correct && currentAnswer.pickedRationale && (
                    <p className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
                      Conduta mais adequada
                    </p>
                  )}
                  {currentAnswer.explanationIsMarkdown ? (
                    <div className="mt-1">
                      <Suspense
                        fallback={
                          <p className="whitespace-pre-line text-sm leading-relaxed text-foreground/90">
                            {currentAnswer.explanation}
                          </p>
                        }
                      >
                        <LessonMarkdown>{currentAnswer.explanation}</LessonMarkdown>
                      </Suspense>
                    </div>
                  ) : (
                    <p className="mt-1 text-sm leading-relaxed text-foreground/90">
                      {currentAnswer.explanation}
                    </p>
                  )}
                </div>
              )}

              <Button type="button" onClick={handleNext} className="h-11 w-full">
                {isLastCase ? "Ver meu primeiro mapa" : "Próximo caso"}
              </Button>
            </div>
          )}
        </div>
      </div>

      <div className="mt-4 text-center">
        <button
          type="button"
          onClick={onExit}
          className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
        >
          Voltar ao início
        </button>
      </div>
    </div>
  );
}
