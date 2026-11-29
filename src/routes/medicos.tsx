import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState } from "react";
import { Flame, Loader2, Route as RouteIcon, ShieldCheck, Timer } from "lucide-react";
import { getSupabase } from "@/integrations/supabase/client";
import { isCookieBannerOpen, subscribeCookieBanner } from "@/components/cookie-consent";
import { GoogleCrmStep } from "@/components/medicos/google-crm-step";
import { CasePreview, DecisionPreview, MapPreview } from "@/components/medicos/product-preview";
import { SaveMapForm } from "@/components/medicos/save-map-form";
import {
  emptyTrialState,
  isThemeMastered,
  readStoredTrialState,
  TRIAL_STORAGE_KEY,
  TrialQuiz,
  TrialResult,
  writeStoredTrialState,
  type StoredTrialState,
} from "@/components/medicos/trial-quiz";
import { registrarEvento } from "@/components/visit-tracker";
import { Button } from "@/components/ui/button";
import { getTrialCases } from "@/lib/trial-cases.functions";
import type { TrialCasePublic } from "@/lib/trial-cases";
import {
  captureUtm,
  clearRedirectUtm,
  getConsent,
  getUtm,
  trackMeta,
  trackingEnabled,
} from "@/lib/tracking";

/**
 * Página de campanha para médicos. O único caminho é: resolver 3 casos clínicos, ver o primeiro
 * mapa e só então salvar o resultado (e-mail e senha; depois nome, CRM/UF e declaração).
 * Nada na página pede cadastro antes do teste.
 * Regras (anúncios e CFM 2.336/2023): a página inicial não cita nome de medicamento e não promete
 * resultado; o acesso à plataforma continua restrito a médicos com CRM informado.
 */
export const Route = createFileRoute("/medicos")({
  head: () => ({
    meta: [
      { title: "A escola do médico do futuro — Doutiva" },
      {
        name: "description",
        content:
          "Resolva 3 casos clínicos e veja seu primeiro mapa de lacunas. A partir dele, a IA monta uma trilha só sua. Grátis, exclusivo para médicos.",
      },
      { property: "og:title", content: "A escola do médico do futuro — Doutiva" },
      {
        property: "og:description",
        content:
          "15 aulas com sessões guiadas, fontes primárias e casos clínicos. Só para médicos.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: MedicosPage,
});

const TOTAL_CASOS = 3;
const DURACAO_TESTE = "poucos minutos";
const TEXTO_CTA = "Fazer 3 casos agora, grátis";
const TEMPO_MAXIMO_CARGA_MS = 12_000;

const MOSTRAR_CURADORIA = false; // TODO(Juliano): preencher a curadoria médica abaixo e trocar para true

const SUBTITULO_PADRAO = "Uma trilha única, montada a partir das suas lacunas";
const SUBTITULOS_POR_CONTEUDO: Record<string, string> = {
  a1_escola: SUBTITULO_PADRAO,
  a2_lacunas: "Descubra o que você ainda não domina, com casos clínicos",
  a3_diario: "Um caso clínico por dia, escolhido para o seu momento",
};

/**
 * Imagem do topo. É a mesma do anúncio em que o médico tocou (pelo utm_content), para a página
 * continuar de onde o anúncio parou. São imagens da própria Doutiva, já usadas no site e nos
 * anúncios, recortadas para celular (-m) e computador (-d) em public/medicos/.
 */
type HeroImage = { mobile: string; desktop: string; width: number; height: number };

const HERO_ESCOLA: HeroImage = {
  mobile: "/medicos/hero-escola-m.webp",
  desktop: "/medicos/hero-escola-d.webp",
  width: 819,
  height: 1000,
};
const HERO_POR_CONTEUDO: Record<string, HeroImage> = {
  a1_escola: HERO_ESCOLA,
  a2_lacunas: {
    mobile: "/medicos/hero-lacunas-m.webp",
    desktop: "/medicos/hero-lacunas-d.webp",
    width: 708,
    height: 864,
  },
  a3_diario: {
    mobile: "/medicos/hero-diario-m.webp",
    desktop: "/medicos/hero-diario-d.webp",
    width: 819,
    height: 1000,
  },
};

type CuradorSlot = {
  // TODO(Juliano): preencher nome, CRM/UF, especialidade e foto opcional de até 2 responsáveis pela curadoria
  nome: string;
  crm: string;
  especialidade: string;
  foto?: string;
};

const CURADORIA: CuradorSlot[] = [
  // TODO(Juliano): adicionar até 2 responsáveis pela curadoria médica (foto opcional, nome, CRM/UF, especialidade)
];

/** Os 3 passos do teste. Cada um é mostrado com a miniatura da tela correspondente. */
const PASSOS = [
  {
    title: "Leia o caso",
    text: "Um paciente de consultório, com os exames.",
    Preview: CasePreview,
  },
  {
    title: "Decida a conduta",
    text: "A correção comentada aparece na hora.",
    Preview: DecisionPreview,
  },
  {
    title: "Veja o seu mapa",
    text: "Em cada tema, o que você domina e onde há lacuna.",
    Preview: MapPreview,
  },
];

/** O que vem depois de salvar o mapa. */
const DEPOIS_DO_MAPA = [
  { icon: RouteIcon, text: "Você estuda só o que ainda falta." },
  { icon: Flame, text: "Um caso clínico por dia, escolhido para o seu momento." },
  { icon: Timer, text: "Sessões curtas, entre um atendimento e outro." },
];

type CompletarMode = "none" | "checking" | "crm";
type TrialStatus = "loading" | "ready" | "error";
type CtaEvent = "cta_topo" | "cta_meio" | "cta_fim" | "cta_fixo";

function comPrazo<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Cabeçalho. Na página inicial fica por cima da imagem do topo (`overlay`). */
function PageHeader({
  showLogin = true,
  overlay = false,
}: {
  showLogin?: boolean;
  overlay?: boolean;
}) {
  return (
    <header className={overlay ? "absolute inset-x-0 top-0 z-10" : "border-b border-border/60"}>
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-5 md:h-16 md:px-6">
        <img src="/brand/logo-doutiva.png" alt="Doutiva" className="h-8 w-auto md:h-10" />
        {showLogin && (
          <Link
            to="/auth"
            className={`text-sm hover:text-foreground ${overlay ? "text-foreground/80" : "text-muted-foreground"}`}
          >
            Entrar
          </Link>
        )}
      </div>
    </header>
  );
}

function MedicosPage() {
  const navigate = useNavigate();
  const loadTrialCases = useServerFn(getTrialCases);

  // O anúncio de origem vem na URL (utm_content), então já vale na página enviada pelo servidor:
  // título de apoio e imagem certos desde o primeiro quadro, sem troca depois de carregar.
  const search = Route.useSearch() as Record<string, unknown>;
  const contentFromUrl =
    typeof search["utm_content"] === "string" ? search["utm_content"].trim() : "";
  const [storedContent, setStoredContent] = useState("");
  const contentKey = contentFromUrl || storedContent;
  const subtitle = SUBTITULOS_POR_CONTEUDO[contentKey] ?? SUBTITULO_PADRAO;
  const hero = HERO_POR_CONTEUDO[contentKey] ?? HERO_ESCOLA;

  const [completarMode, setCompletarMode] = useState<CompletarMode>("none");

  const [trialCases, setTrialCases] = useState<TrialCasePublic[]>([]);
  const [trialStatus, setTrialStatus] = useState<TrialStatus>("loading");
  const [trialState, setTrialState] = useState<StoredTrialState>(emptyTrialState);

  const [ctaInView, setCtaInView] = useState(true);
  const [cookieBannerOpen, setCookieBannerOpen] = useState(false);

  const topCtaRef = useRef<HTMLButtonElement | null>(null);
  const midCtaRef = useRef<HTMLButtonElement | null>(null);
  const endCtaRef = useRef<HTMLButtonElement | null>(null);
  const loadSeq = useRef(0);

  const view: "landing" | "trial" | "result" = !trialState.open
    ? "landing"
    : trialState.showResult && trialStatus === "ready"
      ? "result"
      : "trial";

  // Cada etapa (início, teste, mapa) começa do topo da tela.
  const previousView = useRef(view);
  useEffect(() => {
    if (previousView.current === view) return;
    previousView.current = view;
    window.scrollTo({ top: 0 });
  }, [view]);

  useEffect(() => {
    captureUtm();
    // Sem utm_content na URL (visita que continuou navegando), vale o anúncio guardado na sessão.
    setStoredContent((getUtm()["utm_content"] ?? "").trim());
    trackMeta("ViewContent");
  }, []);

  const fetchTrialCases = useCallback(async () => {
    const seq = ++loadSeq.current;
    setTrialStatus("loading");
    try {
      const list = await comPrazo(loadTrialCases(), TEMPO_MAXIMO_CARGA_MS);
      if (seq !== loadSeq.current) return;
      if (!Array.isArray(list) || list.length < TOTAL_CASOS) {
        throw new Error("trial cases unavailable");
      }
      const active = list.slice(0, TOTAL_CASOS);
      const validKeys = new Set(active.map((c) => c.key));
      setTrialCases(active);
      setTrialState((prev) => {
        const answers = prev.answers.filter((a) => validKeys.has(a.caseKey));
        const reconciled: StoredTrialState = {
          version: 1,
          open: prev.open,
          index: Math.min(prev.index, active.length - 1),
          showResult:
            prev.showResult && active.every((c) => answers.some((a) => a.caseKey === c.key)),
          answers,
        };
        if (reconciled.open || reconciled.answers.length > 0) writeStoredTrialState(reconciled);
        return reconciled;
      });
      setTrialStatus("ready");
    } catch {
      if (seq !== loadSeq.current) return;
      setTrialStatus("error");
    }
  }, [loadTrialCases]);

  // Conta a falha só quando o médico chega a ver o aviso (não quando a busca antecipada falha
  // em segundo plano, por exemplo ao fechar a página no meio do carregamento).
  useEffect(() => {
    if (view === "trial" && trialStatus === "error") registrarEvento("teste_erro");
  }, [view, trialStatus]);

  // Os casos são buscados assim que a página abre, para o teste começar sem espera no toque.
  useEffect(() => {
    const saved = readStoredTrialState();
    if (saved.open || saved.answers.length > 0) setTrialState(saved);
    void fetchTrialCases();
    return () => {
      loadSeq.current += 1;
    };
  }, [fetchTrialCases]);

  useEffect(() => {
    setCookieBannerOpen(isCookieBannerOpen() || (trackingEnabled() && getConsent() === null));
    return subscribeCookieBanner(setCookieBannerOpen);
  }, []);

  // Volta do login com Google: confere a sessão e, se faltar o CRM, pede só ele.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("completar") !== "1") return;

    const client = getSupabase();
    if (!client) return;

    let active = true;
    setCompletarMode("checking");

    const handleSession = (session: { user: { user_metadata?: Record<string, unknown> } }) => {
      if (!active) return;
      const existingCrm =
        typeof session.user.user_metadata?.["crm"] === "string"
          ? session.user.user_metadata["crm"].trim()
          : "";
      if (existingCrm) {
        clearRedirectUtm();
        void navigate({ to: "/mapa", replace: true });
        return;
      }
      setCompletarMode("crm");
    };

    let fallbackTimer: ReturnType<typeof setTimeout> | undefined;

    void client.auth.getSession().then(({ data }) => {
      if (!active) return;
      if (data.session) {
        handleSession(data.session);
        return;
      }
      const hasOAuthReturn = params.has("code") || window.location.hash.includes("access_token");
      if (!hasOAuthReturn) {
        setCompletarMode("none");
      } else {
        fallbackTimer = setTimeout(() => {
          if (active) setCompletarMode("none");
        }, 5000);
      }
    });

    const { data: sub } = client.auth.onAuthStateChange((_event, session) => {
      if (session) {
        if (fallbackTimer) clearTimeout(fallbackTimer);
        handleSession(session);
      }
    });

    return () => {
      active = false;
      if (fallbackTimer) clearTimeout(fallbackTimer);
      sub.subscription.unsubscribe();
    };
  }, [navigate]);

  // Página inicial: profundidade de leitura e botão fixo do celular. O botão fixo aparece sempre
  // que nenhum dos botões da página está inteiro na parte visível da tela (o aviso de cookies,
  // quando aberto, cobre o rodapé e conta como área não visível).
  useEffect(() => {
    if (typeof window === "undefined" || completarMode !== "none" || view !== "landing") return;

    let frame = 0;
    const measure = () => {
      frame = 0;
      const banner = document.querySelector("[data-cookie-banner]");
      const limit = banner ? banner.getBoundingClientRect().top : window.innerHeight;
      const visible = [topCtaRef.current, midCtaRef.current, endCtaRef.current].some((el) => {
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        return rect.height > 0 && rect.top >= 0 && rect.bottom <= limit;
      });
      setCtaInView(visible);

      const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
      if (maxScroll <= 0) return;
      const pct = (window.scrollY / maxScroll) * 100;
      if (pct >= 50) registrarEvento("scroll_50");
      if (pct >= 90) registrarEvento("scroll_90");
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(measure);
    };

    measure();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [completarMode, view, cookieBannerOpen]);

  function updateTrialState(next: StoredTrialState) {
    setTrialState(next);
    writeStoredTrialState(next);
  }

  function openTrial(cta: CtaEvent) {
    registrarEvento(cta);
    registrarEvento("teste_abriu");
    updateTrialState({ ...trialState, open: true });
    if (trialStatus === "error") void fetchTrialCases();
  }

  function exitTrial() {
    updateTrialState({ ...trialState, open: false });
  }

  if (completarMode === "checking") {
    return (
      <div className="min-h-screen bg-background">
        <PageHeader showLogin={false} />
        <main className="mx-auto flex max-w-md flex-col items-center px-5 py-16 text-center">
          <p className="text-sm text-muted-foreground">Confirmando seu acesso…</p>
        </main>
      </div>
    );
  }

  if (completarMode === "crm") {
    return (
      <div className="min-h-screen bg-background">
        <PageHeader showLogin={false} />
        <main className="mx-auto max-w-md px-5 py-10 md:py-16">
          <GoogleCrmStep />
        </main>
      </div>
    );
  }

  const showMobileStickyBar = view === "landing" && !ctaInView;

  return (
    <div className="relative min-h-screen bg-background">
      {/* Na página inicial o cabeçalho fica por cima da imagem do topo. */}
      <PageHeader overlay={view === "landing"} />

      {view === "trial" && (
        <main className="mx-auto max-w-2xl px-5 py-6 md:px-6 md:py-12">
          <h1 className="sr-only">Teste com 3 casos clínicos</h1>
          <section id="teste-clinico" aria-label="Teste com 3 casos clínicos">
            {trialStatus === "loading" && (
              <div
                role="status"
                className="flex items-center justify-center gap-2 rounded-sm border border-border/70 bg-card/60 p-8 text-sm text-muted-foreground"
              >
                <Loader2 className="h-4 w-4 animate-spin" /> Preparando os 3 casos…
              </div>
            )}

            {trialStatus === "error" && (
              <div className="rounded-sm border border-border/70 bg-card/60 p-6 text-center md:p-8">
                <h2 className="font-serif text-xl leading-snug">
                  Não conseguimos carregar os casos agora
                </h2>
                <p className="mt-2 text-sm text-muted-foreground">
                  Pode ser a conexão. Tente de novo em instantes.
                </p>
                <Button
                  type="button"
                  onClick={() => void fetchTrialCases()}
                  className="mt-5 h-11 w-full sm:w-auto sm:px-8"
                >
                  Tentar de novo
                </Button>
                <div className="mt-4">
                  <button
                    type="button"
                    onClick={exitTrial}
                    className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
                  >
                    Voltar ao início
                  </button>
                </div>
              </div>
            )}

            {trialStatus === "ready" && (
              <TrialQuiz
                cases={trialCases}
                state={trialState}
                onStateChange={updateTrialState}
                onReload={() => void fetchTrialCases()}
                onExit={exitTrial}
              />
            )}
          </section>
        </main>
      )}

      {view === "result" && (
        <main className="mx-auto max-w-xl space-y-5 px-5 py-6 md:px-6 md:py-12">
          <h1 className="sr-only">Seu primeiro mapa de lacunas</h1>
          <section id="teste-clinico" aria-label="Resultado do teste">
            <TrialResult cases={trialCases} answers={trialState.answers} />
          </section>
          <SaveMapForm
            signupSource="lp_medicos_teste"
            trialStorageKey={TRIAL_STORAGE_KEY}
            trialResult={trialCases.map((item) => {
              const answer = trialState.answers.find((a) => a.caseKey === item.key);
              return { theme: item.theme, mastered: answer ? isThemeMastered(answer) : false };
            })}
          />
        </main>
      )}

      {view === "landing" && (
        <main>
          {/* Topo: a imagem do anúncio, o título e o botão do teste, tudo na primeira tela. */}
          <section className="relative isolate flex min-h-[min(calc(100svh_-_5.5rem),42rem)] flex-col overflow-hidden md:min-h-[40rem]">
            <div className="absolute inset-x-0 top-0 -z-10 h-[68%] md:inset-y-0 md:left-[30%] md:h-full">
              <picture className="contents">
                <source media="(min-width: 768px)" srcSet={hero.desktop} type="image/webp" />
                <img
                  src={hero.mobile}
                  alt=""
                  width={hero.width}
                  height={hero.height}
                  fetchPriority="high"
                  decoding="async"
                  className="h-full w-full object-cover"
                />
              </picture>
              {/* Véus: escurecem atrás do cabeçalho e fundem a imagem com o fundo da página. */}
              <div className="absolute inset-0 bg-[linear-gradient(to_bottom,oklch(0.13_0.012_260/0.62)_0%,oklch(0.13_0.012_260/0.06)_34%,oklch(0.13_0.012_260/0.5)_68%,oklch(0.13_0.012_260)_100%)] md:hidden" />
              <div className="absolute inset-0 hidden bg-[linear-gradient(to_right,oklch(0.13_0.012_260)_0%,oklch(0.13_0.012_260/0.5)_38%,oklch(0.13_0.012_260/0.12)_100%)] md:block" />
              <div className="absolute inset-x-0 bottom-0 hidden h-40 bg-gradient-to-t from-background to-transparent md:block" />
            </div>

            <div className="mx-auto mt-auto w-full max-w-6xl px-5 pb-10 pt-24 md:my-auto md:px-6 md:pb-16 md:pt-28">
              <div className="relative max-w-xl">
                {/* No celular o texto sobe por cima da imagem: este véu garante a leitura. */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -inset-x-5 -bottom-10 -top-14 -z-10 bg-[linear-gradient(to_bottom,oklch(0.13_0.012_260/0)_0%,oklch(0.13_0.012_260/0.6)_4.5rem,oklch(0.13_0.012_260/0.92)_9.5rem,oklch(0.13_0.012_260)_14rem)] md:hidden"
                />
                <span className="inline-flex items-center gap-2 rounded-sm border border-gold/45 bg-background/45 px-3 py-1 text-[10px] uppercase tracking-[0.25em] text-gold backdrop-blur-sm">
                  <ShieldCheck className="h-3.5 w-3.5" /> Exclusivo para médicos
                </span>
                <h1 className="mt-4 text-balance font-display text-[2.15rem] font-bold leading-[1.06] sm:text-5xl md:mt-6 md:text-6xl">
                  A escola do médico do futuro
                </h1>
                <p className="mt-3 text-balance font-serif text-lg leading-snug text-gold md:text-2xl">
                  {subtitle}
                </p>
                <p className="mt-3.5 max-w-lg text-[15px] leading-relaxed text-foreground/75 md:mt-5 md:text-lg">
                  Resolva 3 casos clínicos em {DURACAO_TESTE} e veja seu primeiro mapa de lacunas.
                  Você começa agora, sem preencher nada.
                </p>

                <Button
                  ref={topCtaRef}
                  type="button"
                  onClick={() => openTrial("cta_topo")}
                  className="mt-5 h-12 w-full px-7 text-base font-semibold sm:w-auto md:mt-7"
                >
                  {TEXTO_CTA}
                </Button>
              </div>
            </div>
          </section>

          {/* Como funciona: os 3 passos, cada um com a miniatura da tela. */}
          <section
            aria-labelledby="como-funciona-titulo"
            className="mx-auto max-w-6xl px-5 py-12 md:px-6 md:py-20"
          >
            <h2
              id="como-funciona-titulo"
              className="font-serif text-[1.7rem] leading-tight md:text-4xl"
            >
              3 casos, um primeiro mapa
            </h2>
            <p className="mt-2 text-sm text-muted-foreground md:text-base">Leva {DURACAO_TESTE}.</p>

            <ol className="mt-8 grid gap-10 md:mt-10 md:grid-cols-3 md:gap-8">
              {PASSOS.map(({ title, text, Preview }, idx) => (
                <li key={title} className="flex flex-col">
                  <div className="flex items-start gap-3.5">
                    <span
                      aria-hidden="true"
                      className="font-display text-4xl leading-[0.9] text-gold tabular-nums"
                    >
                      {idx + 1}
                    </span>
                    <div>
                      <h3 className="text-lg leading-snug">{title}</h3>
                      <p className="mt-0.5 text-sm text-muted-foreground">{text}</p>
                    </div>
                  </div>
                  <div className="mt-4 md:mt-5">
                    <Preview />
                  </div>
                </li>
              ))}
            </ol>

            <div className="mt-9 md:mt-12 md:text-center">
              <Button
                ref={midCtaRef}
                type="button"
                onClick={() => openTrial("cta_meio")}
                className="h-12 w-full px-7 text-base font-semibold sm:w-auto"
              >
                {TEXTO_CTA}
              </Button>
            </div>
          </section>

          {/* Depois do mapa: a trilha. */}
          <section
            aria-labelledby="depois-titulo"
            className="relative isolate overflow-hidden border-y border-border/50"
          >
            <div className="relative -z-10 h-60 md:absolute md:inset-y-0 md:right-0 md:h-auto md:w-[58%]">
              <picture className="contents">
                <source
                  media="(min-width: 768px)"
                  srcSet="/medicos/faixa-decisao-d.webp"
                  type="image/webp"
                />
                <img
                  src="/medicos/faixa-decisao-m.webp"
                  alt=""
                  width={900}
                  height={661}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover"
                />
              </picture>
              <div className="absolute inset-0 bg-[linear-gradient(to_bottom,oklch(0.13_0.012_260/0.15)_0%,oklch(0.13_0.012_260/0.35)_55%,oklch(0.13_0.012_260)_100%)] md:hidden" />
              <div className="absolute inset-0 hidden bg-[linear-gradient(to_right,oklch(0.13_0.012_260)_0%,oklch(0.13_0.012_260/0.45)_40%,oklch(0.13_0.012_260/0.1)_100%)] md:block" />
            </div>

            <div className="mx-auto max-w-6xl px-5 pb-12 md:px-6 md:py-24">
              <div className="-mt-12 max-w-md md:mt-0">
                <h2
                  id="depois-titulo"
                  className="text-balance font-serif text-[1.7rem] leading-tight md:text-4xl"
                >
                  Depois, a IA monta a sua trilha
                </h2>
                <ul className="mt-5 space-y-3.5">
                  {DEPOIS_DO_MAPA.map(({ icon: Icon, text }) => (
                    <li key={text} className="flex items-start gap-3">
                      <Icon className="mt-0.5 h-5 w-5 shrink-0 text-gold" />
                      <span className="text-[15px] leading-snug text-foreground/90">{text}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-6 text-sm text-muted-foreground">
                  Primeira trilha disponível:{" "}
                  <span className="text-foreground">Peptídeos na Medicina de Precisão</span>{" "}
                  (gratuita, sem cartão).
                </p>
              </div>
            </div>
          </section>

          {MOSTRAR_CURADORIA && CURADORIA.length > 0 && (
            <section className="mx-auto max-w-6xl space-y-3 px-5 py-12 md:px-6">
              <h2 className="font-serif text-xl">Quem está por trás</h2>
              <p className="text-xs uppercase tracking-[0.2em] text-gold">Curadoria médica</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {CURADORIA.slice(0, 2).map((curador) => (
                  <div
                    key={`${curador.nome}-${curador.crm}`}
                    className="flex items-center gap-3 rounded-sm border border-border/70 bg-card/60 p-3"
                  >
                    {curador.foto && (
                      <img
                        src={curador.foto}
                        alt={curador.nome}
                        width={48}
                        height={48}
                        loading="lazy"
                        className="h-12 w-12 shrink-0 rounded-full object-cover"
                      />
                    )}
                    <div className="min-w-0 text-xs">
                      <p className="truncate font-medium text-foreground">{curador.nome}</p>
                      <p className="text-muted-foreground">{curador.crm}</p>
                      <p className="truncate text-muted-foreground">{curador.especialidade}</p>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Fecho: o mesmo botão, para quem leu até o fim. */}
          <section className="relative isolate overflow-hidden">
            <img
              src="/medicos/fecho-dna.webp"
              alt=""
              width={1200}
              height={670}
              loading="lazy"
              decoding="async"
              className="absolute inset-0 -z-10 h-full w-full object-cover opacity-70"
            />
            <div className="absolute inset-0 -z-10 bg-[linear-gradient(to_bottom,oklch(0.13_0.012_260)_0%,oklch(0.13_0.012_260/0.45)_45%,oklch(0.13_0.012_260)_100%)]" />
            <div className="mx-auto max-w-6xl px-5 py-14 text-center md:px-6 md:py-24">
              <h2 className="text-balance font-serif text-[1.7rem] leading-tight md:text-4xl">
                Comece pelo primeiro caso
              </h2>
              <p className="mx-auto mt-2.5 max-w-md text-sm text-muted-foreground">
                Conteúdo baseado em diretrizes e literatura, com referências em cada aula.
              </p>
              <Button
                ref={endCtaRef}
                type="button"
                onClick={() => openTrial("cta_fim")}
                className="mt-6 h-12 w-full px-7 text-base font-semibold sm:w-auto"
              >
                {TEXTO_CTA}
              </Button>
            </div>
          </section>
        </main>
      )}

      <footer className="border-t border-border/60 pb-[var(--cookie-banner-h,0px)]">
        <div className="mx-auto flex max-w-6xl flex-wrap gap-4 px-5 py-6 text-xs text-muted-foreground md:px-6">
          <span>Doutiva · Conteúdo educacional para médicos</span>
          <Link to="/termos" className="hover:text-foreground">
            Termos
          </Link>
          <Link to="/privacidade" className="hover:text-foreground">
            Privacidade
          </Link>
        </div>
        {/* Espaço para a barra fixa do celular não cobrir o rodapé. */}
        {view === "landing" && <div aria-hidden="true" className="h-[4.5rem] md:hidden" />}
      </footer>

      {showMobileStickyBar && (
        <div
          style={{ bottom: "var(--cookie-banner-h, 0px)" }}
          className={`fixed inset-x-0 z-50 border-t border-border/70 bg-background px-4 pt-2.5 md:hidden ${
            cookieBannerOpen ? "pb-2.5" : "pb-[max(0.625rem,env(safe-area-inset-bottom))]"
          }`}
        >
          <Button
            type="button"
            className="h-12 w-full text-base"
            onClick={() => openTrial("cta_fixo")}
          >
            {TEXTO_CTA}
          </Button>
        </div>
      )}
    </div>
  );
}
