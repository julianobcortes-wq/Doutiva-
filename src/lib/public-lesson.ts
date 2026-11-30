import type { Slide } from "@/content/lesson-types";
import type { PublicClinicalCase } from "@/lib/clinical-case-public";

/**
 * Lesson session the browser may hold. Slides and the pocket guide are included;
 * the case has no answer key. The monograph stays on the server until Aprofundar.
 */
export type PublicRichLesson = {
  slides: Slide[];
  quickRef: string;
  clinicalCase: PublicClinicalCase | null;
};
