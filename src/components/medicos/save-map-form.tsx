import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Eye, EyeOff } from "lucide-react";
import { getSupabase } from "@/integrations/supabase/client";
import { registrarEvento } from "@/components/visit-tracker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isValidCrmUf, validateCrm } from "@/lib/crm";
import { LEGAL_VERSIONS } from "@/lib/legal-versions";
import { clearRedirectUtm, getUtm, persistUtmForRedirect, trackMeta } from "@/lib/tracking";
import {
  buildSavedTrialResult,
  TRIAL_RESULT_META_KEY,
  type SavedTrialItem,
} from "@/lib/trial-result";

/**
 * O login com Google está ligado no Supabase, mas sem a chave secreta do Google (OAuth).
 * Clicar levava a uma página de erro do Supabase. Fica escondido até a chave ser configurada.
 */
export const GOOGLE_LOGIN_ATIVO = false; // TODO(Juliano): configurar chave secreta do Google OAuth no Supabase e trocar para true

export const UFS =
  "AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" ");

const SELECT_CLASS =
  "flex h-11 w-full rounded-md border border-input bg-background px-3 text-base shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring md:text-sm";

type FormErrors = {
  email?: string;
  password?: string;
  name?: string;
  crm?: string;
  uf?: string;
  consent?: string;
};

type ErroCadastro = {
  campo?: "email" | "password";
  texto: string;
  jaExiste?: boolean;
};

/** Traduz o erro do provedor de login para uma mensagem que o médico entende. */
function lerErroCadastro(err: unknown): ErroCadastro {
  const obj = err && typeof err === "object" ? (err as Record<string, unknown>) : {};
  const code = typeof obj["code"] === "string" ? obj["code"].toLowerCase() : "";
  const message = typeof obj["message"] === "string" ? obj["message"].toLowerCase() : "";

  if (code === "user_already_exists" || message.includes("already registered")) {
    return { campo: "email", texto: "Este e-mail já tem acesso na Doutiva.", jaExiste: true };
  }
  if (code === "weak_password" || message.includes("password")) {
    return {
      campo: "password",
      texto: "Escolha uma senha mais forte, com pelo menos 8 caracteres.",
    };
  }
  if (
    code === "email_address_invalid" ||
    (message.includes("email") && message.includes("invalid"))
  ) {
    return { campo: "email", texto: "Informe um e-mail válido." };
  }
  if (
    code.includes("rate_limit") ||
    message.includes("rate limit") ||
    message.includes("security purposes") ||
    message.includes("too many")
  ) {
    return { texto: "Muitas tentativas em sequência. Aguarde um minuto e tente de novo." };
  }
  const name = typeof obj["name"] === "string" ? obj["name"] : "";
  if (
    name === "AuthRetryableFetchError" ||
    message.includes("failed to fetch") ||
    message.includes("load failed") ||
    message.includes("network")
  ) {
    return { texto: "Sem conexão. Verifique a internet e tente de novo." };
  }
  return { texto: "Não foi possível salvar agora. Tente novamente em instantes." };
}

function GoogleGlyph() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 shrink-0">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h6.44a5.51 5.51 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.29v3.1A12 12 0 0 0 12 24Z"
      />
      <path fill="#FBBC05" d="M5.29 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.29a12 12 0 0 0 0 10.8l4-3.1Z" />
      <path
        fill="#EA4335"
        d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.6l4 3.1c.94-2.84 3.59-4.95 6.71-4.95Z"
      />
    </svg>
  );
}

function StepHeader({ step }: { step: 1 | 2 }) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
        Passo {step} de 2
      </p>
      <div className="mt-2 grid grid-cols-2 gap-1.5" aria-hidden="true">
        <span className="h-1 rounded-full bg-gold" />
        <span className={`h-1 rounded-full ${step === 2 ? "bg-gold" : "bg-secondary"}`} />
      </div>
    </div>
  );
}

type SaveMapFormProps = {
  /** Gravado em `signup_source` no cadastro. */
  signupSource: string;
  /** Chave do sessionStorage a limpar depois que o acesso é criado. */
  trialStorageKey?: string;
  /** Resultado da amostra (tema + domina/lacuna), gravado na conta junto com o acesso. */
  trialResult?: readonly SavedTrialItem[];
};

/**
 * Salvar o mapa depois do teste, em dois passos: primeiro o acesso (e-mail e senha), depois a
 * confirmação de médico (nome, CRM/UF e declaração). A conta só é criada no fim do passo 2,
 * então ninguém entra na plataforma sem CRM informado.
 * É um formulário só: e-mail e senha continuam nele (escondidos) no passo 2, para o navegador
 * oferecer guardar a senha quando o acesso é criado.
 */
export function SaveMapForm({ signupSource, trialStorageKey, trialResult }: SaveMapFormProps) {
  const navigate = useNavigate();
  const sectionRef = useRef<HTMLElement | null>(null);

  const [step, setStep] = useState<1 | 2>(1);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [name, setName] = useState("");
  const [crm, setCrm] = useState("");
  const [uf, setUf] = useState("");
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<FormErrors>({});
  const [emailTaken, setEmailTaken] = useState(false);

  // Ao mudar de passo, traz o início do cartão para a tela e deixa pronto o campo certo:
  // o nome ao avançar, ou o campo com erro quando o envio devolve o médico ao passo 1.
  const previousStep = useRef<1 | 2>(1);
  const focusAfterStep = useRef<string | null>(null);
  useEffect(() => {
    if (previousStep.current === step) return;
    previousStep.current = step;
    sectionRef.current?.scrollIntoView({ block: "start" });
    const target = focusAfterStep.current ?? (step === 2 ? "salvar-nome" : null);
    focusAfterStep.current = null;
    if (target) document.getElementById(target)?.focus({ preventScroll: true });
  }, [step]);

  function clearFieldError(field: keyof FormErrors) {
    setErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
  }

  function focusField(id: string) {
    if (typeof document === "undefined") return;
    document.getElementById(id)?.focus();
  }

  function handleFormFocus(e: React.FocusEvent<HTMLFormElement>) {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) {
      registrarEvento("salvar_inicio");
    }
  }

  async function handleGoogle() {
    const client = getSupabase();
    if (!client) {
      toast.error("Não foi possível salvar agora. Tente novamente em instantes.");
      return;
    }
    registrarEvento("google_clique");
    persistUtmForRedirect();
    setGoogleLoading(true);
    try {
      const { error } = await client.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/medicos?completar=1`,
        },
      });
      if (error) {
        toast.error("Não foi possível continuar com Google. Use o e-mail abaixo.");
      }
    } finally {
      setGoogleLoading(false);
    }
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (step === 1) submitStep1();
    else void submitStep2();
  }

  function submitStep1() {
    const nextErrors: FormErrors = {};

    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      nextErrors.email = "Informe um e-mail válido.";
      registrarEvento("form_erro_email");
    }
    if (password.length < 8) {
      nextErrors.password = "A senha precisa ter pelo menos 8 caracteres.";
      registrarEvento("form_erro_senha");
    }

    if (nextErrors.email || nextErrors.password) {
      setErrors(nextErrors);
      setEmailTaken(false);
      focusField(nextErrors.email ? "salvar-email" : "salvar-senha");
      return;
    }

    setErrors({});
    setEmailTaken(false);
    registrarEvento("salvar_passo2");
    setStep(2);
  }

  async function submitStep2() {
    if (loading) return;
    const nextErrors: FormErrors = {};
    const trimmedName = name.trim();
    const trimmedEmail = email.trim();

    if (trimmedName.length < 3) {
      nextErrors.name = "Informe o nome completo.";
      registrarEvento("form_erro_nome");
    }

    const ufValid = isValidCrmUf(uf);
    if (!ufValid) {
      nextErrors.uf = "Selecione a UF.";
      registrarEvento("form_erro_uf");
    }

    const crmCheck = validateCrm(crm, ufValid ? uf : "SP");
    if (!crmCheck.ok || !crmCheck.digits) {
      nextErrors.crm = crmCheck.error ?? "CRM inválido.";
      registrarEvento("form_erro_crm");
    }

    if (!consent) {
      nextErrors.consent = "Confirme que você é médico(a) e aceita os termos.";
      registrarEvento("form_erro_aceite");
    }

    if (nextErrors.name || nextErrors.crm || nextErrors.uf || nextErrors.consent) {
      setErrors(nextErrors);
      focusField(
        nextErrors.name
          ? "salvar-nome"
          : nextErrors.crm
            ? "salvar-crm"
            : nextErrors.uf
              ? "salvar-uf"
              : "salvar-aceite",
      );
      return;
    }

    const client = getSupabase();
    if (!client) {
      toast.error("Não foi possível salvar agora. Tente novamente em instantes.");
      return;
    }

    setErrors({});
    // Intenção qualificada (CRM + termos ok) antes do signUp — sem dado pessoal no Pixel.
    registrarEvento("form_envio");
    trackMeta("Lead");

    const savedTrial = trialResult ? buildSavedTrialResult(trialResult) : null;

    setLoading(true);
    try {
      const { data, error } = await client.auth.signUp({
        email: trimmedEmail,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/mapa`,
          data: {
            full_name: trimmedName,
            crm: crmCheck.digits,
            crm_uf: uf.toUpperCase(),
            specialty: null,
            phone: null,
            signup_source: signupSource,
            declared_physician: true,
            consent_at: new Date().toISOString(),
            terms_version: LEGAL_VERSIONS.terms,
            privacy_version: LEGAL_VERSIONS.privacy,
            ...(savedTrial ? { [TRIAL_RESULT_META_KEY]: savedTrial } : {}),
            ...getUtm(),
          },
        },
      });
      if (error) throw error;

      clearRedirectUtm();
      if (trialStorageKey) {
        try {
          window.sessionStorage.removeItem(trialStorageKey);
        } catch {
          // sem sessionStorage: nada a limpar
        }
      }
      registrarEvento("cadastro_ok");
      trackMeta("CompleteRegistration");

      if (data.session) {
        toast.success("Mapa salvo. Vamos ao seu diagnóstico completo.");
        await navigate({ to: "/mapa" });
        return;
      }
      setPendingEmail(trimmedEmail);
    } catch (err) {
      const erro = lerErroCadastro(err);
      if (erro.campo) {
        setErrors({ [erro.campo]: erro.texto });
        setEmailTaken(Boolean(erro.jaExiste));
        focusAfterStep.current = erro.campo === "email" ? "salvar-email" : "salvar-senha";
        setStep(1);
      } else {
        toast.error(erro.texto);
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <section
      id="salvar-mapa"
      ref={sectionRef}
      aria-labelledby="salvar-mapa-titulo"
      className="scroll-mt-4 rounded-sm border border-border/70 bg-card/60 p-5 md:p-7"
    >
      {pendingEmail ? (
        <div className="space-y-4 text-center">
          <h2 id="salvar-mapa-titulo" className="font-serif text-2xl">
            Confirme seu e-mail
          </h2>
          <p className="text-sm text-muted-foreground">
            Enviamos um link para <span className="break-all text-foreground">{pendingEmail}</span>.
            Abra o e-mail e o seu mapa abre em seguida.
          </p>
        </div>
      ) : (
        <form
          onSubmit={handleSubmit}
          onFocusCapture={handleFormFocus}
          className="space-y-4"
          noValidate
        >
          <StepHeader step={step} />
          <div>
            <h2 id="salvar-mapa-titulo" className="font-serif text-2xl leading-snug">
              Salve seu mapa
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
              {step === 1
                ? "Crie seu acesso para guardar este resultado e continuar o diagnóstico."
                : "A Doutiva é exclusiva para médicos. O CRM informado é conferido na base pública do CFM."}
            </p>
          </div>

          {GOOGLE_LOGIN_ATIVO && step === 1 && (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={handleGoogle}
                disabled={googleLoading}
                className="h-11 w-full gap-2"
              >
                <GoogleGlyph />
                {googleLoading ? "Conectando…" : "Continuar com Google"}
              </Button>

              <div className="flex items-center gap-3 text-[11px] uppercase tracking-[0.2em] text-muted-foreground">
                <span className="h-px flex-1 bg-border" />
                ou
                <span className="h-px flex-1 bg-border" />
              </div>
            </>
          )}

          {/* Passo 1. Continua no formulário (escondido) durante o passo 2. */}
          <div hidden={step !== 1} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="salvar-email">E-mail</Label>
              <Input
                id="salvar-email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  clearFieldError("email");
                  setEmailTaken(false);
                }}
                aria-invalid={Boolean(errors.email)}
                aria-describedby={errors.email ? "salvar-email-erro" : undefined}
                className="h-11"
                required
              />
              {errors.email && (
                <p id="salvar-email-erro" role="alert" className="text-xs text-destructive">
                  {errors.email}{" "}
                  {emailTaken && (
                    <Link to="/auth" className="font-medium underline underline-offset-4">
                      Entrar
                    </Link>
                  )}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="salvar-senha">Crie uma senha</Label>
              <div className="relative">
                <Input
                  id="salvar-senha"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  autoCapitalize="none"
                  minLength={8}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    clearFieldError("password");
                  }}
                  aria-invalid={Boolean(errors.password)}
                  aria-describedby={errors.password ? "salvar-senha-erro" : "salvar-senha-dica"}
                  className="h-11 pr-11"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                  aria-pressed={showPassword}
                  className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-muted-foreground hover:text-foreground"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {errors.password ? (
                <p id="salvar-senha-erro" role="alert" className="text-xs text-destructive">
                  {errors.password}
                </p>
              ) : (
                <p id="salvar-senha-dica" className="text-xs text-muted-foreground">
                  Pelo menos 8 caracteres.
                </p>
              )}
            </div>
          </div>

          {step === 2 && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="salvar-nome">Nome completo</Label>
                <Input
                  id="salvar-nome"
                  name="name"
                  autoComplete="name"
                  autoCapitalize="words"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    clearFieldError("name");
                  }}
                  aria-invalid={Boolean(errors.name)}
                  aria-describedby={errors.name ? "salvar-nome-erro" : undefined}
                  className="h-11"
                  required
                />
                {errors.name && (
                  <p id="salvar-nome-erro" role="alert" className="text-xs text-destructive">
                    {errors.name}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-[1fr_96px] gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="salvar-crm">CRM</Label>
                  <Input
                    id="salvar-crm"
                    name="crm"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={12}
                    value={crm}
                    onChange={(e) => {
                      setCrm(e.target.value);
                      clearFieldError("crm");
                    }}
                    aria-invalid={Boolean(errors.crm)}
                    aria-describedby={errors.crm ? "salvar-crm-erro" : undefined}
                    className="h-11"
                    required
                  />
                  {errors.crm && (
                    <p id="salvar-crm-erro" role="alert" className="text-xs text-destructive">
                      {errors.crm}
                    </p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="salvar-uf">UF</Label>
                  <select
                    id="salvar-uf"
                    name="uf"
                    value={uf}
                    onChange={(e) => {
                      setUf(e.target.value);
                      clearFieldError("uf");
                    }}
                    aria-invalid={Boolean(errors.uf)}
                    aria-describedby={errors.uf ? "salvar-uf-erro" : undefined}
                    required
                    className={SELECT_CLASS}
                  >
                    <option value="" disabled>
                      UF
                    </option>
                    {UFS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                  {errors.uf && (
                    <p id="salvar-uf-erro" role="alert" className="text-xs text-destructive">
                      {errors.uf}
                    </p>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="salvar-aceite"
                  className="flex items-start gap-3 text-xs leading-relaxed text-muted-foreground"
                >
                  <input
                    id="salvar-aceite"
                    type="checkbox"
                    name="consent"
                    checked={consent}
                    onChange={(e) => {
                      setConsent(e.target.checked);
                      clearFieldError("consent");
                    }}
                    aria-invalid={Boolean(errors.consent)}
                    aria-describedby={errors.consent ? "salvar-aceite-erro" : undefined}
                    className="mt-0.5 h-4 w-4 shrink-0"
                    required
                  />
                  <span>
                    Declaro que sou médico(a) com CRM ativo e aceito os{" "}
                    <Link to="/termos" target="_blank" className="underline underline-offset-4">
                      Termos
                    </Link>{" "}
                    e a{" "}
                    <Link
                      to="/privacidade"
                      target="_blank"
                      className="underline underline-offset-4"
                    >
                      Política de Privacidade
                    </Link>
                    .
                  </span>
                </label>
                {errors.consent && (
                  <p id="salvar-aceite-erro" role="alert" className="text-xs text-destructive">
                    {errors.consent}
                  </p>
                )}
              </div>
            </>
          )}

          <Button type="submit" className="h-11 w-full" disabled={loading}>
            {step === 1 ? "Continuar" : loading ? "Salvando seu mapa…" : "Ver meu mapa completo"}
          </Button>

          {step === 2 && (
            <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
              <span className="min-w-0 truncate">{email.trim()}</span>
              <button
                type="button"
                onClick={() => {
                  setErrors({});
                  setStep(1);
                }}
                className="shrink-0 underline underline-offset-4 hover:text-foreground"
              >
                voltar
              </button>
            </div>
          )}
        </form>
      )}
    </section>
  );
}
