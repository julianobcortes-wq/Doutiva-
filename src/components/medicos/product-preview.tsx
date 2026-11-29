import { CheckCircle2, Stethoscope } from "lucide-react";
import { TRIAL_TEASER } from "@/lib/trial-teaser";

/**
 * Miniaturas das telas do teste, desenhadas com o mesmo estilo das telas de verdade. Servem de
 * imagem do produto na página inicial. São ilustração: ficam fora da leitura de tela (o texto ao
 * lado de cada uma já diz o que acontece no passo).
 */

const FRAME =
  "rounded-sm border border-border/70 bg-card/85 p-4 text-left shadow-[0_24px_60px_-32px_oklch(0.82_0.13_205/0.45)]";

/** Linha de texto ilustrada (as alternativas de verdade só aparecem dentro do teste). */
function Line({ width, tone = "soft" }: { width: string; tone?: "soft" | "strong" }) {
  return (
    <span
      className={`block h-1.5 rounded-full ${tone === "strong" ? "bg-foreground/45" : "bg-foreground/20"}`}
      style={{ width }}
    />
  );
}

/** Passo 1: o caso, com o começo do enunciado e os exames. */
export function CasePreview() {
  return (
    <div aria-hidden="true" className={FRAME}>
      <p className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground">Caso 1 de 3</p>
      <div className="mt-1.5 grid grid-cols-3 gap-1">
        <span className="h-0.5 rounded-full bg-gold" />
        <span className="h-0.5 rounded-full bg-secondary" />
        <span className="h-0.5 rounded-full bg-secondary" />
      </div>

      <p className="mt-3 flex items-center gap-1.5 text-[9px] uppercase tracking-[0.2em] text-gold">
        <Stethoscope className="h-3 w-3 shrink-0" />
        {TRIAL_TEASER.theme}
      </p>
      <p className="mt-1.5 font-serif text-[17px] leading-snug text-foreground">
        {TRIAL_TEASER.title}
      </p>
      <p className="mt-1.5 text-xs leading-relaxed text-foreground/80">{TRIAL_TEASER.excerpt}</p>

      <dl className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-sm border border-border/60 bg-border/60">
        {TRIAL_TEASER.data.map((row) => (
          <div key={row.label} className="bg-background/80 px-2.5 py-2">
            <dt className="text-[9px] uppercase tracking-[0.16em] text-muted-foreground">
              {row.label}
            </dt>
            <dd className="mt-0.5 text-xs font-medium tabular-nums text-foreground">{row.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const OPTION_LINES: readonly (readonly [string, string])[] = [
  ["86%", "52%"],
  ["92%", "64%"],
  ["78%", "38%"],
];

/** Passo 2: a pergunta, a escolha e a correção comentada. */
export function DecisionPreview() {
  return (
    <div aria-hidden="true" className={FRAME}>
      <p className="text-xs font-medium leading-snug text-foreground">{TRIAL_TEASER.question}</p>

      <div className="mt-3 space-y-1.5">
        {OPTION_LINES.map(([first, second], idx) => {
          const picked = idx === 1;
          return (
            <div
              key={first}
              className={`flex items-center gap-2.5 rounded-sm border px-2.5 py-2 ${
                picked ? "border-emerald-500/60 bg-emerald-500/10" : "border-border/50 opacity-70"
              }`}
            >
              <div className="min-w-0 flex-1 space-y-1.5">
                <Line width={first} tone={picked ? "strong" : "soft"} />
                <Line width={second} tone={picked ? "strong" : "soft"} />
              </div>
              {picked && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />}
            </div>
          );
        })}
      </div>

      <div className="mt-3 rounded-sm border border-gold/35 bg-gold/5 px-2.5 py-2.5">
        <p className="text-[9px] font-medium uppercase tracking-[0.18em] text-emerald-400">
          Conduta correta
        </p>
        <div className="mt-2 space-y-1.5">
          <Line width="94%" />
          <Line width="88%" />
          <Line width="61%" />
        </div>
      </div>
    </div>
  );
}

/** Passo 3: o primeiro mapa, com um resultado de exemplo. */
export function MapPreview() {
  return (
    <div aria-hidden="true" className={FRAME}>
      <div className="flex items-baseline justify-between gap-3">
        <p className="font-serif text-[17px] leading-snug text-foreground">Seu primeiro mapa</p>
        <p className="shrink-0 text-[10px] text-muted-foreground">exemplo</p>
      </div>

      <ul className="mt-3 divide-y divide-border/60 rounded-sm border border-border/60 bg-background/60">
        {TRIAL_TEASER.mapExample.map((row) => (
          <li key={row.theme} className="flex items-center justify-between gap-2.5 px-2.5 py-2">
            <span className="min-w-0 text-xs font-medium leading-snug text-foreground">
              {row.theme}
            </span>
            <span
              className={`shrink-0 rounded-sm border px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-[0.12em] ${
                row.mastered
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                  : "border-rose-500/35 bg-rose-500/10 text-rose-200"
              }`}
            >
              {row.mastered ? "Domina" : "Lacuna"}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
