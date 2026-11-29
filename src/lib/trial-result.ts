/**
 * Resultado da amostra de 3 casos da página /medicos, guardado na conta quando o médico salva o
 * mapa (metadados do próprio usuário). É só para leitura: aparece em "Seu mapa clínico" enquanto
 * o diagnóstico completo não fica pronto. Não entra no cálculo de domínio nem na trilha.
 */
export const TRIAL_RESULT_META_KEY = "lp_trial";

const MAX_ITEMS = 3;
const MAX_THEME_LENGTH = 80;

export type SavedTrialItem = { theme: string; mastered: boolean };

export type SavedTrialResult = {
  v: 1;
  /** Quando a amostra foi salva (ISO 8601). */
  at: string;
  items: SavedTrialItem[];
};

function cleanItems(raw: unknown): SavedTrialItem[] {
  if (!Array.isArray(raw)) return [];
  const items: SavedTrialItem[] = [];
  for (const entry of raw) {
    if (items.length >= MAX_ITEMS) break;
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;
    const theme =
      typeof row["theme"] === "string" ? row["theme"].trim().slice(0, MAX_THEME_LENGTH) : "";
    if (!theme || typeof row["mastered"] !== "boolean") continue;
    if (items.some((item) => item.theme === theme)) continue;
    items.push({ theme, mastered: row["mastered"] });
  }
  return items;
}

/** Monta o que vai para a conta. Devolve null quando não há nada válido para guardar. */
export function buildSavedTrialResult(
  items: readonly SavedTrialItem[],
  now: Date = new Date(),
): SavedTrialResult | null {
  const clean = cleanItems(items);
  if (clean.length === 0) return null;
  return { v: 1, at: now.toISOString(), items: clean };
}

/** Lê o que está na conta sem confiar no formato (o usuário pode editar os próprios metadados). */
export function parseSavedTrialResult(raw: unknown): SavedTrialResult | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (obj["v"] !== 1) return null;
  const items = cleanItems(obj["items"]);
  if (items.length === 0) return null;
  return { v: 1, at: typeof obj["at"] === "string" ? obj["at"] : "", items };
}
