import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { redactClinicalCaseJson } from "@/lib/clinical-case-public";
import { accessForCourse, isFreeCourseSlug, subscriptionIsActive } from "@/lib/freemium";

async function loadSubStatus(
  supabase: { from: (t: string) => any },
  userId: string,
): Promise<string | null> {
  const { data } = await supabase
    .from("user_subscriptions")
    .select("status")
    .eq("user_id", userId)
    .maybeSingle();
  return (data?.status as string | undefined) ?? null;
}

export const listCourses = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("courses")
      .select("id, slug, title, subtitle, category, level, duration_minutes, featured, instructor_name, cover_url")
      .eq("published", true)
      .order("featured", { ascending: false })
      .order("created_at", { ascending: true });
    if (error) throw error;
    const status = await loadSubStatus(context.supabase, context.userId);
    const paid = subscriptionIsActive(status);
    return (data ?? []).map((c) => ({
      ...c,
      free: isFreeCourseSlug(c.slug),
      access: accessForCourse(c.slug, status),
      subscribed: paid,
    }));
  });

export const getCourseBySlug = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { slug: string }) => z.object({ slug: z.string().min(1).max(120) }).parse(d))
  .handler(async ({ context, data }) => {
    const { supabase, userId } = context;
    const { data: course, error } = await supabase
      .from("courses")
      .select("*")
      .eq("slug", data.slug)
      .eq("published", true)
      .maybeSingle();
    if (error) throw error;
    if (!course) return null;

    // Omit full monograph from the course payload — treatises are large and only
    // needed in "Aprofundar". Player loop uses slides / case / key_points / quick_ref.
    const { data: lessons } = await supabase
      .from("lessons")
      .select("id, title, description, video_url, duration_minutes, position, module_title, module_position, content, key_points, refs, evidence_level, slides, clinical_case, quick_ref, reviewed_by, reviewed_at")
      .eq("course_id", course.id)
      .order("position", { ascending: true });

    const { data: enrollment } = await supabase
      .from("enrollments")
      .select("id")
      .eq("course_id", course.id)
      .eq("user_id", userId)
      .maybeSingle();

    let progressIds: string[] = [];
    if (lessons && lessons.length > 0) {
      const { data: progress } = await supabase
        .from("lesson_progress")
        .select("lesson_id")
        .in("lesson_id", lessons.map((l) => l.id));
      progressIds = (progress ?? []).map((p) => p.lesson_id);
    }

    // Lightweight ids-only probe so Aprofundar CTA shows without shipping treatises.
    const { data: monoIds } = await supabase
      .from("lessons")
      .select("id")
      .eq("course_id", course.id)
      .not("monograph", "is", null)
      .neq("monograph", "");
    const hasMono = new Set((monoIds ?? []).map((r) => r.id as string));

    // Strip answer keys from clinical_case before the student client receives the course.
    let safeLessons = (lessons ?? []).map((l) => ({
      ...l,
      monograph: null as string | null,
      has_monograph: hasMono.has(l.id),
      clinical_case: redactClinicalCaseJson(l.clinical_case) ?? null,
      priority: 0 as number,
      priority_band: null as string | null,
    }));

    // Onda 3 — universidade adaptativa: ordena pelo mapa (lacunas primeiro)
    try {
      const { getMastery } = await import("@/lib/brain/brain.server");
      const map = await getMastery(supabase as never, userId);
      if (map.ready) {
        const lessonIds = safeLessons.map((l) => l.id);
        const { data: links } = await supabase
          .from("lesson_topics" as never)
          .select("lesson_id, topic_id")
          .in("lesson_id", lessonIds);
        const bandScore = (band: string) =>
          band === "red" ? 30 : band === "yellow" ? 15 : band === "green" ? -5 : 0;
        const masteryByTopic = new Map(map.mastery.map((m) => [m.topic_id, m]));
        const priority = new Map<string, { score: number; band: string | null }>();
        for (const row of (links as { lesson_id: string; topic_id: string }[] | null) ?? []) {
          const m = masteryByTopic.get(row.topic_id);
          if (!m || m.attempts === 0) continue;
          const prev = priority.get(row.lesson_id) ?? { score: 0, band: null };
          const add = bandScore(m.band) + Math.max(0, 40 - m.score) / 10;
          priority.set(row.lesson_id, {
            score: prev.score + add,
            band: prev.band === "red" ? "red" : m.band,
          });
        }
        safeLessons = safeLessons
          .map((l) => {
            const p = priority.get(l.id);
            return {
              ...l,
              priority: p?.score ?? 0,
              priority_band: p?.band ?? null,
            };
          })
          .sort((a, b) => {
            if (b.priority !== a.priority) return b.priority - a.priority;
            return (a.position ?? 0) - (b.position ?? 0);
          });
      }
    } catch {
      /* mapa ainda não migrado — ordem editorial */
    }

    const status = await loadSubStatus(supabase, userId);
    const access = accessForCourse(course.slug as string, status);
    const locked = access === "locked";

    // Embedded decks are resolved here, only for lessons this user may open.
    // The browser receives slides + redacted case. Answer keys stay on the server.
    const { shapeStudentLesson } = await import("@/lib/server/resolve-rich");
    const rawById = new Map((lessons ?? []).map((l) => [l.id, l]));
    const lessonsOut = safeLessons.map((l) => {
      const raw = rawById.get(l.id);
      return shapeStudentLesson(
        {
          ...l,
          position: raw?.position ?? l.position,
          slides: raw?.slides,
          clinical_case: raw?.clinical_case,
          quick_ref: raw?.quick_ref ?? null,
        },
        course.slug as string,
        locked ? "locked" : "full",
        hasMono.has(l.id),
      );
    });

    return {
      ...course,
      lessons: lessonsOut,
      enrolled: !!enrollment,
      progress: progressIds,
      access,
      free: isFreeCourseSlug(course.slug as string),
      subscribed: subscriptionIsActive(status),
      adaptive: safeLessons.some((l) => l.priority > 0),
    };
  });

/** Full treatise for Aprofundar — loaded on demand, not with the guided session. */
export const getLessonMonograph = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { lessonId: string }) => z.object({ lessonId: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const { data: lesson, error } = await context.supabase
      .from("lessons")
      .select("id, title, position, slides, clinical_case, monograph, refs, quick_ref, courses!inner(slug)")
      .eq("id", data.lessonId)
      .maybeSingle();
    if (error) throw error;
    if (!lesson) throw new Error("Aula não encontrada");
    const slug = (lesson as { courses?: { slug?: string } | { slug?: string }[] }).courses;
    const courseSlug = Array.isArray(slug) ? slug[0]?.slug : slug?.slug;
    if (courseSlug) {
      const status = await loadSubStatus(context.supabase, context.userId);
      if (accessForCourse(courseSlug, status) === "locked") {
        throw new Error("Monografia disponível em Protocolos.");
      }
    }
    let monograph = (lesson.monograph as string | null) ?? "";
    let quickRef = (lesson.quick_ref as string | null) ?? "";
    // DB columns override the built-in files. Files fill only what the row left empty.
    if (courseSlug && (!monograph.trim() || !quickRef.trim())) {
      const { resolveRich } = await import("@/lib/server/resolve-rich");
      const rich = resolveRich(
        {
          position: lesson.position as number,
          slides: lesson.slides,
          clinical_case: lesson.clinical_case,
          monograph,
          quick_ref: quickRef,
        },
        courseSlug,
      );
      if (rich) {
        if (!monograph.trim()) monograph = rich.monograph ?? "";
        if (!quickRef.trim()) quickRef = rich.quickRef ?? "";
      }
    }
    return {
      id: lesson.id as string,
      title: lesson.title as string,
      monograph,
      refs: (lesson.refs as { citation: string; url?: string }[] | null) ?? [],
      quickRef,
    };
  });

export const enrollInCourse = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { courseId: string }) => z.object({ courseId: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const { data: course, error: courseErr } = await context.supabase
      .from("courses")
      .select("slug")
      .eq("id", data.courseId)
      .maybeSingle();
    if (courseErr) throw courseErr;
    if (!course) throw new Error("Curso não encontrado");
    const status = await loadSubStatus(context.supabase, context.userId);
    if (accessForCourse(course.slug as string, status) === "locked") {
      throw new Error("Esta trilha exige Protocolos. Assine para matricular.");
    }
    const { error } = await context.supabase
      .from("enrollments")
      .insert({ course_id: data.courseId, user_id: context.userId });
    if (error && !error.message.includes("duplicate")) throw error;
    return { ok: true };
  });

export const toggleLessonComplete = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { lessonId: string }) => z.object({ lessonId: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const { supabase, userId } = context;
    const { data: existing } = await supabase
      .from("lesson_progress")
      .select("id")
      .eq("lesson_id", data.lessonId)
      .eq("user_id", userId)
      .maybeSingle();
    if (existing) {
      await supabase.from("lesson_progress").delete().eq("id", existing.id);
      return { completed: false };
    }
    await supabase.from("lesson_progress").insert({ lesson_id: data.lessonId, user_id: userId });
    // XP/Créditos só na primeira conclusão de cada aula (trava no banco).
    const { data: reward } = await supabase.rpc("award_lesson", { _lesson_id: data.lessonId });
    return { completed: true, awarded: Boolean((reward as { awarded?: boolean } | null)?.awarded) };
  });