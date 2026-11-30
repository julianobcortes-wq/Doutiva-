import type { RichLesson, Slide } from "@/content/lesson-types";
import { toCase, toSlides } from "@/content/lesson-normalize";
import { getRichLesson } from "@/content/peptides";
import { redactClinicalCaseJson, toPublicClinicalCase } from "@/lib/clinical-case-public";
import type { PublicRichLesson } from "@/lib/public-lesson";

export type LessonContentInput = {
  position: number;
  slides?: unknown;
  monograph?: string | null;
  clinical_case?: unknown;
  quick_ref?: string | null;
};

/**
 * Built-in curated decks (Peptídeos) win for the freemium flagship.
 * Other courses: database content wins; files are the fallback.
 * Server-only: importing this module pulls the embedded lessons.
 */
export function resolveRich(lesson: LessonContentInput, courseSlug: string): RichLesson | null {
  const curated = getRichLesson(courseSlug, lesson.position);
  if (curated && curated.slides.length >= 5) return curated;

  const slides = toSlides(lesson.slides);
  const c = toCase(lesson.clinical_case);
  const mono = lesson.monograph?.trim() ?? "";
  const qr = lesson.quick_ref?.trim() ?? "";
  if (slides.length || c || mono || qr) {
    return {
      slides,
      monograph: mono,
      quickRef: qr,
      clinicalCase: c ?? { title: "", vignette: "", data: [], question: "", options: [], teaching: "", reward: 0 },
    };
  }
  return curated;
}

export type PublicSession = {
  rich: PublicRichLesson;
  hasMonograph: boolean;
};

/** Ready lesson for an authenticated student. Answer keys never leave this function. */
export function toPublicSession(lesson: LessonContentInput, courseSlug: string): PublicSession | null {
  const rich = resolveRich(lesson, courseSlug);
  if (!rich) return null;
  const hasCase = !!rich.clinicalCase?.vignette && rich.clinicalCase.options.length >= 2;
  const hasSlides = rich.slides.length > 0;
  const hasGuide = !!rich.quickRef?.trim();
  const hasMonograph = !!rich.monograph?.trim();
  if (!hasSlides && !hasGuide && !hasMonograph && !hasCase) return null;
  return {
    hasMonograph,
    rich: {
      slides: rich.slides,
      quickRef: rich.quickRef ?? "",
      clinicalCase: hasCase ? toPublicClinicalCase(rich.clinicalCase) : null,
    },
  };
}

type StudentLessonBase = LessonContentInput & {
  content?: unknown;
  key_points?: unknown;
  refs?: unknown;
  video_url?: unknown;
  has_monograph?: boolean;
};

/**
 * Payload for one lesson on the course page.
 * Locked lessons keep syllabus fields only — embedded files are not read into the response.
 */
export function shapeStudentLesson<T extends StudentLessonBase>(
  lesson: T,
  courseSlug: string,
  access: "full" | "locked",
  hasMonographInDb: boolean,
): T & {
  rich: PublicRichLesson | null;
  has_monograph: boolean;
  slides: Slide[] | null;
  clinical_case: ReturnType<typeof redactClinicalCaseJson>;
  quick_ref: string | null;
  monograph: null;
} {
  if (access === "locked") {
    return {
      ...lesson,
      content: null,
      key_points: null,
      refs: null,
      slides: null,
      clinical_case: null,
      quick_ref: null,
      video_url: null,
      monograph: null,
      has_monograph: false,
      rich: null,
    };
  }

  const session = toPublicSession(lesson, courseSlug);
  return {
    ...lesson,
    monograph: null,
    has_monograph: hasMonographInDb || !!session?.hasMonograph,
    rich: session?.rich ?? null,
    slides: session ? session.rich.slides : toSlides(lesson.slides),
    quick_ref: session ? session.rich.quickRef : (typeof lesson.quick_ref === "string" ? lesson.quick_ref : null),
    clinical_case: session ? session.rich.clinicalCase : redactClinicalCaseJson(lesson.clinical_case),
  };
}
