import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Flame,
  Loader2,
  Map as MapIcon,
  Route as RouteIcon,
  ShieldCheck,
  Timer,
} from "lucide-react";
import { getSupabase } from "@/integrations/supabase/client";
import { isCookieBannerOpen, subscribeCookieBanner } from "@/components/cookie-consent";
import { GoogleCrmStep } from "@/components/medicos/google-crm-step";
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

const MOSTRAR_TELAS = false; // TODO(Juliano): colocar as 3 imagens em public/medicos/ e trocar para true
const MOSTRAR_CURADORIA = false; // TODO(Juliano): preencher a curadoria médica abaixo e trocar para true

const SUBTITULO_PADRAO = "Uma trilha única, montada a partir das suas lacunas";
const SUBTITULOS_POR_CONTEUDO: Record<string, string> = {
  a1_escola: SUBTITULO_PADRAO,
  a2_lacunas: "Descubra o que você ainda não domina, com casos clínicos",
  a3_diario: "Um caso clínico por dia, escolhido para o seu momento",
};

const TELAS_PRODUTO = [
  {
    src: "/medicos/tela-mapa.webp",
    caption: "Seu mapa de lacunas",
    width: 750,
    height: 1334,
  },
  {
    src: "/medicos/tela-caso.webp",
    caption: "O caso clínico do dia",
    width: 750,
    height: 1334,
  },
  {
    src: "/medicos/tela-trilha.webp",
    caption: "Sua trilha",
    width: 750,
    height: 1334,
  },
] as const;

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

const HIGHLIGHTS = [
  {
    icon: MapIcon,
    title: "Mapa das suas lacunas",
    text: "Um diagnóstico com casos clínicos mostra o que você já domina e o que falta.",
  },
  {
    icon: RouteIcon,
    title: "Uma trilha só sua",
    text: "A IA monta o caminho de estudo a partir das suas lacunas, sem estudar o que você já sabe.",
  },
  {
    icon: Flame,
    title: "Caso clínico todo dia",
    text: "Um desafio curto por dia, escolhido para o seu momento.",
  },
  {
    icon: Timer,
    title: "Sessões curtas",
    text: "Lâminas, pontos-chave e um caso para decidir, para estudar entre um atendimento e outro.",
  },
];

const PASSOS = [
  {
    title: "Resolva 3 casos clínicos",
    text: "Casos curtos de consultório, com a correção comentada na hora.",
  },
  {
    title: "Veja seu primeiro mapa",
    text: "Em cada tema, o que você já domina e onde há lacuna.",
  },
  {
    title: "Continue o diagnóstico",
    text: "Salve o mapa e a IA monta a sua trilha a partir dele.",
  },
];

type CompletarMode = "none" | "checking" | "crm";
type TrialStatus = "loading" | "ready" | "error";
type CtaEvent = "cta_topo" | "cta_meio" | "cta_fixo";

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

function PageHeader({ showLogin = true }: { showLogin?: boolean }) {
  return (
    <header className="border-b border-border/60">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-5 md:h-16 md:px-6">
        <img src="/brand/logo-doutiva.png" alt="Doutiva" className="h-8 w-auto md:h-10" />
        {showLogin && (
          <Link to="/auth" className="text-sm text-muted-foreground hover:text-foreground">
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

  const [subtitle, setSubtitle] = useState(SUBTITULO_PADRAO);
  const [completarMode, setCompletarMode] = useState<CompletarMode>("none");

  const [trialCases, setTrialCases] = useState<TrialCasePublic[]>([]);
  const [trialStatus, setTrialStatus] = useState<TrialStatus>("loading");
  const [trialState, setTrialState] = useState<StoredTrialState>(emptyTrialState);

  const [ctaInView, setCtaInView] = useState(true);
  const [cookieBannerOpen, setCookieBannerOpen] = useState(false);

  const topCtaRef = useRef<HTMLButtonElement | null>(null);
  const midCtaRef = useRef<HTMLButtonElement | null>(null);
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
    const params = new URLSearchParams(window.location.search);
    const utmContent = (params.get("utm_content") ?? getUtm()["utm_content"] ?? "").trim();
    if (utmContent && SUBTITULOS_POR_CONTEUDO[utmContent]) {
      setSubtitle(SUBTITULOS_POR_CONTEUDO[utmContent]);
    }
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
      const visible = [topCtaRef.current, midCtaRef.current].some((el) => {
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
    <div className="min-h-screen bg-background">
      <PageHeader />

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
        <main className="mx-auto grid max-w-6xl gap-9 px-5 py-7 md:grid-cols-[1fr_400px] md:items-start md:gap-x-12 md:gap-y-10 md:px-6 md:py-16">
          <section className="md:col-start-1 md:row-start-1">
            <span className="inline-flex items-center gap-2 rounded-sm border border-gold/40 px-3 py-1 text-[10px] uppercase tracking-[0.25em] text-gold">
              <ShieldCheck className="h-3.5 w-3.5" /> Exclusivo para médicos
            </span>
            <h1 className="mt-4 font-serif text-3xl leading-[1.12] tracking-tight sm:text-4xl md:mt-6 md:text-5xl">
              A escola do médico do futuro
            </h1>
            <p className="mt-2.5 font-serif text-xl leading-snug text-gold md:mt-3 md:text-2xl">
              {subtitle}
            </p>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-muted-foreground md:mt-5 md:text-lg">
              Resolva 3 casos clínicos em {DURACAO_TESTE} e veja seu primeiro mapa de lacunas. Você
              começa agora, sem preencher nada.
            </p>

            <Button
              ref={topCtaRef}
              type="button"
              onClick={() => openTrial("cta_topo")}
              className="mt-5 h-12 w-full px-6 text-base sm:w-auto"
            >
              {TEXTO_CTA}
            </Button>

            <ul className="mt-9 grid gap-5 md:mt-10 md:gap-6">
              {HIGHLIGHTS.map(({ icon: Icon, title, text }) => (
                <li key={title} className="flex gap-3.5 md:gap-4">
                  <Icon className="mt-0.5 h-5 w-5 shrink-0 text-gold" />
                  <div>
                    <p className="font-medium">{title}</p>
                    <p className="text-sm text-muted-foreground">{text}</p>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <aside
            aria-labelledby="como-funciona-titulo"
            className="rounded-sm border border-border/70 bg-card/60 p-5 md:sticky md:top-8 md:col-start-2 md:row-span-2 md:row-start-1 md:p-7"
          >
            <p className="text-[10px] uppercase tracking-[0.25em] text-gold">Como funciona</p>
            <h2 id="como-funciona-titulo" className="mt-1.5 font-serif text-2xl leading-snug">
              3 casos, um primeiro mapa
            </h2>
            <ol className="mt-4 space-y-3.5">
              {PASSOS.map((passo, idx) => (
                <li key={passo.title} className="flex gap-3">
                  <span
                    aria-hidden="true"
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-gold/50 text-xs font-medium text-gold"
                  >
                    {idx + 1}
                  </span>
                  <div>
                    <p className="font-medium leading-snug">{passo.title}</p>
                    <p className="mt-0.5 text-sm text-muted-foreground">{passo.text}</p>
                  </div>
                </li>
              ))}
            </ol>
            <Button
              ref={midCtaRef}
              type="button"
              onClick={() => openTrial("cta_meio")}
              className="mt-5 h-12 w-full text-base"
            >
              {TEXTO_CTA}
            </Button>
            <p className="mt-2.5 text-center text-xs text-muted-foreground">
              Leva {DURACAO_TESTE}.
            </p>
          </aside>

          <section className="max-w-xl space-y-8 md:col-start-1 md:row-start-2">
            {MOSTRAR_TELAS && (
              <div className="space-y-4">
                <h2 className="font-serif text-2xl">Veja como funciona</h2>
                <div className="grid gap-4 md:grid-cols-3">
                  {TELAS_PRODUTO.map((tela) => (
                    <figure
                      key={tela.src}
                      className="overflow-hidden rounded-sm border border-border/70 bg-card/60"
                    >
                      <img
                        src={tela.src}
                        alt={tela.caption}
                        width={tela.width}
                        height={tela.height}
                        loading="lazy"
                        className="h-auto w-full object-cover"
                      />
                      <figcaption className="border-t border-border/60 px-3 py-2 text-xs text-muted-foreground">
                        {tela.caption}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              </div>
            )}

            <p className="text-sm text-muted-foreground">
              Primeira trilha disponível:{" "}
              <span className="text-foreground">Peptídeos na Medicina de Precisão</span> (gratuita,
              sem cartão).
            </p>

            {MOSTRAR_CURADORIA && CURADORIA.length > 0 && (
              <div className="space-y-3">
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
              </div>
            )}

            <p className="border-l border-gold/30 pl-4 text-sm text-muted-foreground">
              Conteúdo baseado em diretrizes e literatura, com referências em cada aula.
            </p>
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
