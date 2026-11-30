import { describe, expect, it } from "vitest";
import { PEPTIDES_SLUG } from "@/content/peptides";
import { shapeStudentLesson } from "@/lib/server/resolve-rich";

const RATIONALE = "Dupla correção: produto irregular";
const TEACHING = "Raciocínio Doutiva";

function lesson(position: number) {
  return {
    id: `lesson-${position}`,
    title: `Aula ${position}`,
    position,
    description: "ementa visível",
    content: "texto legado",
    key_points: ["ponto"],
    refs: [{ citation: "ref" }],
    video_url: "https://example.com/v",
    slides: null,
    clinical_case: null,
    quick_ref: null,
    monograph: null,
  };
}

describe("shapeStudentLesson", () => {
  it("sends the embedded lesson with a redacted case when the course is open", () => {
    const open = shapeStudentLesson(lesson(1), PEPTIDES_SLUG, "full", false);
    expect(open.rich?.slides.length).toBeGreaterThanOrEqual(5);
    expect(open.rich?.clinicalCase?.options.length).toBeGreaterThanOrEqual(2);
    expect(open.rich?.clinicalCase?.vignette.length).toBeGreaterThan(20);
    expect(open.has_monograph).toBe(true);
    expect(open.monograph).toBeNull();

    const json = JSON.stringify(open);
    expect(json).not.toContain('"correct"');
    expect(json).not.toContain('"rationale"');
    expect(json).not.toContain('"teaching"');
    expect(json).not.toContain(RATIONALE);
    expect(json).not.toContain(TEACHING);
    expect(json).not.toMatch(/correct:!0|correct:true/);
  });

  it("omits embedded content when the course is locked", () => {
    const blocked = shapeStudentLesson(lesson(4), PEPTIDES_SLUG, "locked", true);
    expect(blocked.rich).toBeNull();
    expect(blocked.slides).toBeNull();
    expect(blocked.clinical_case).toBeNull();
    expect(blocked.quick_ref).toBeNull();
    expect(blocked.content).toBeNull();
    expect(blocked.key_points).toBeNull();
    expect(blocked.refs).toBeNull();
    expect(blocked.video_url).toBeNull();
    expect(blocked.has_monograph).toBe(false);
    expect(blocked.title).toBe("Aula 4");

    const json = JSON.stringify(blocked);
    expect(json).not.toContain("SURMOUNT");
    expect(json).not.toContain("bulas para obesidade");
    expect(json).not.toContain(RATIONALE);
    expect(json).not.toContain('"correct"');
  });
});
