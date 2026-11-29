/**
 * Amostra do primeiro caso de entrada, desenhada na página /medicos antes do teste para mostrar o
 * produto em vez de descrevê-lo. É um trecho fiel do caso (título, começo do enunciado, 4 exames e
 * a pergunta), sem a lista de medicamentos: a página que recebe os anúncios não cita nome de
 * medicamento.
 * Se os casos de entrada mudarem (TRIAL_CASE_KEYS), atualize aqui. O teste trial-teaser.test.ts
 * falha quando a amostra deixa de bater com o caso de verdade.
 */
export const TRIAL_TEASER = {
  caseKey: "static-4",
  theme: "Risco cardiovascular",
  title: "O executivo pós-infarto",
  excerpt: "Homem de 58 anos, IAM com supra de ST há 8 meses, angioplastia com stent em DA.",
  data: [
    { label: "IMC", value: "31 kg/m²" },
    { label: "HbA1c", value: "5,8%" },
    { label: "LDL-c", value: "52 mg/dL" },
    { label: "TFGe", value: "78 mL/min" },
  ],
  question: "Qual o embasamento mais forte para a conduta?",
  /** Temas dos 3 casos, na ordem do teste. O resultado mostrado ao lado é só um exemplo. */
  mapExample: [
    { theme: "Risco cardiovascular", mastered: false },
    { theme: "Composição corporal e envelhecimento", mastered: true },
    { theme: "Metabolismo e função renal", mastered: true },
  ],
} as const;
