import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (/\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}

const FORBIDDEN = [
  /@\/content\/peptides/,
  /@\/content\/lesson-normalize/,
  /content\/peptides/,
  /content\/lesson-normalize/,
  /@\/lib\/server\//,
];

describe("student UI does not import embedded lessons", () => {
  it("routes and components do not import peptide content or lesson-normalize", () => {
    const hits: string[] = [];
    for (const root of ["src/routes", "src/components"]) {
      for (const file of walk(root)) {
        const text = readFileSync(file, "utf8");
        for (const re of FORBIDDEN) {
          if (re.test(text)) hits.push(`${file} matches ${re}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it("pure slide and case helpers do not read the content files", () => {
    const text = readFileSync("src/content/lesson-normalize.ts", "utf8");
    expect(text).not.toMatch(/peptides|getRichLesson|resolveRich/);
  });

  it("the public slides preview route is gone", () => {
    const routes = walk("src/routes").map((file) => file.replaceAll("\\", "/"));
    expect(routes.some((file) => file.endsWith("slides-preview.tsx"))).toBe(false);
    const tree = readFileSync("src/routeTree.gen.ts", "utf8");
    expect(tree).not.toContain("slides-preview");
  });
});
