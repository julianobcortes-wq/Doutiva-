import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { ShieldCheck } from "lucide-react";
import { getSupabase } from "@/integrations/supabase/client";
import { UFS } from "@/components/medicos/save-map-form";
import { registrarEvento } from "@/components/visit-tracker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isValidCrmUf, validateCrm } from "@/lib/crm";
import { LEGAL_VERSIONS } from "@/lib/legal-versions";
import { clearRedirectUtm, getUtm, trackMeta } from "@/lib/tracking";

type FormErrors = {
  crm?: string;
  uf?: string;
  consent?: string;
};

/**
 * Volta do login com Google (`/medicos?completar=1`): a conta já existe, falta o CRM.
 * Só é alcançado quando o login com Google estiver ligado (ver GOOGLE_LOGIN_ATIVO).
 */
export function GoogleCrmStep() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [crm, setCrm] = useState("");
  const [uf, setUf] = useState("");
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<FormErrors>({});

  function clearFieldError(field: keyof FormErrors) {
    setErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const nextErrors: FormErrors = {};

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

    if (nextErrors.crm || nextErrors.uf || nextErrors.consent) {
      setErrors(nextErrors);
      return;
    }

    const client = getSupabase();
    if (!client) {
      toast.error("Não foi possível salvar agora. Tente novamente em instantes.");
      return;
    }

    setErrors({});
    trackMeta("Lead");
    setLoading(true);
    try {
      const { error } = await client.auth.updateUser({
        data: {
          crm: crmCheck.digits,
          crm_uf: uf.toUpperCase(),
          declared_physician: true,
          consent_at: new Date().toISOString(),
          terms_version: LEGAL_VERSIONS.terms,
          privacy_version: LEGAL_VERSIONS.privacy,
          signup_source: "lp_medicos_google",
          ...getUtm(),
        },
      });
      if (error) throw error;

      clearRedirectUtm();
      registrarEvento("google_crm_ok");
      trackMeta("CompleteRegistration");
      toast.success("CRM confirmado. Vamos mapear suas lacunas.");
      await navigate({ to: "/mapa" });
    } catch {
      toast.error("Não foi possível salvar seu CRM. Tente novamente.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="rounded-sm border border-border/70 bg-card/60 p-6 md:p-8">
      <span className="inline-flex items-center gap-2 rounded-sm border border-gold/40 px-3 py-1 text-[10px] uppercase tracking-[0.25em] text-gold">
        <ShieldCheck className="h-3.5 w-3.5" /> Exclusivo para médicos
      </span>
      <h1 className="mt-4 font-serif text-2xl">Falta só o seu CRM</h1>
      <p className="mt-1.5 text-sm text-muted-foreground">
        A Doutiva é exclusiva para médicos. O CRM informado é conferido na base pública do CFM.
      </p>

      <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
        <div className="grid grid-cols-[1fr_96px] gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="google-crm">CRM</Label>
            <Input
              id="google-crm"
              name="crm"
              inputMode="numeric"
              autoComplete="off"
              value={crm}
              onChange={(e) => {
                setCrm(e.target.value);
                clearFieldError("crm");
              }}
              aria-invalid={Boolean(errors.crm)}
              aria-describedby={errors.crm ? "google-crm-error" : undefined}
              className="h-11"
              required
            />
            {errors.crm && (
              <p id="google-crm-error" role="alert" className="text-xs text-destructive">
                {errors.crm}
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="google-uf">UF</Label>
            <select
              id="google-uf"
              name="uf"
              value={uf}
              onChange={(e) => {
                setUf(e.target.value);
                clearFieldError("uf");
              }}
              aria-invalid={Boolean(errors.uf)}
              aria-describedby={errors.uf ? "google-uf-error" : undefined}
              required
              className="flex h-11 w-full rounded-md border border-input bg-background px-3 text-base shadow-xs md:text-sm"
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
              <p id="google-uf-error" role="alert" className="text-xs text-destructive">
                {errors.uf}
              </p>
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="flex items-start gap-3 text-xs leading-relaxed text-muted-foreground">
            <input
              type="checkbox"
              name="consent"
              checked={consent}
              onChange={(e) => {
                setConsent(e.target.checked);
                clearFieldError("consent");
              }}
              className="mt-0.5 h-4 w-4 shrink-0"
              required
            />
            <span>
              Declaro que sou médico(a) com CRM ativo e aceito os{" "}
              <Link to="/termos" target="_blank" className="underline underline-offset-4">
                Termos
              </Link>{" "}
              e a{" "}
              <Link to="/privacidade" target="_blank" className="underline underline-offset-4">
                Política de Privacidade
              </Link>
              .
            </span>
          </label>
          {errors.consent && (
            <p role="alert" className="text-xs text-destructive">
              {errors.consent}
            </p>
          )}
        </div>

        <Button type="submit" className="h-11 w-full" disabled={loading}>
          {loading ? "Salvando…" : "Ir para meu diagnóstico"}
        </Button>
      </form>
    </section>
  );
}
