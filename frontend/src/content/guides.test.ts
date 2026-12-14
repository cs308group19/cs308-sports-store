import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { guideBySlug, guides } from "./guides";

/** Every text file of the frontend source, plus index.html. */
function frontendFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? frontendFiles(path) : [path];
  });
}

describe("SCRUM-134 guides", () => {
  it("has 3 guides with unique slugs", () => {
    expect(guides).toHaveLength(3);
    expect(new Set(guides.map((guide) => guide.slug)).size).toBe(3);
  });

  it.each(guides)("$slug has 3 picks, at least 3 https sources and a 2 minute read", (guide) => {
    expect(guide.picks).toHaveLength(3);
    expect(guide.sources.length).toBeGreaterThanOrEqual(3);
    for (const source of guide.sources) expect(source.url.startsWith("https://")).toBe(true);
    expect(guide.readTime).toBe("2 min read");
    expect(guideBySlug(guide.slug)).toBe(guide);
  });

  it("finds no guide for an unknown slug", () => {
    expect(guideBySlug("unknown")).toBeUndefined();
  });

  it('leaves no "5 min read" anywhere in the frontend', () => {
    const root = join(import.meta.dirname, "..", "..");
    const files = [...frontendFiles(join(root, "src")), join(root, "index.html")].filter(
      (path) => !path.endsWith(".test.ts") && !/\.(webp|png|jpe?g|svg|ico|woff2?)$/.test(path),
    );
    for (const path of files) expect(readFileSync(path, "utf8"), path).not.toContain("5 min read");
  });
});
