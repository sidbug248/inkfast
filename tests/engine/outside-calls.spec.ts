import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { drawable } from "../../src/lib/og-facts";
import { expect, test } from "../helpers";

/** Which characters a TrueType file can draw, read straight from its character map. */
function charactersIn(file: string) {
  const font = readFileSync(file);
  const tables = font.readUInt16BE(4);
  let cmap = 0;
  for (let i = 0; i < tables; i += 1) {
    const entry = 12 + i * 16;
    if (font.toString("latin1", entry, entry + 4) === "cmap") cmap = font.readUInt32BE(entry + 8);
  }
  expect(cmap, "the font has a character map").toBeGreaterThan(0);
  const covered = new Set<number>();
  const subtables = font.readUInt16BE(cmap + 2);
  for (let i = 0; i < subtables; i += 1) {
    const at = cmap + font.readUInt32BE(cmap + 4 + i * 8 + 4);
    if (font.readUInt16BE(at) !== 4) continue;
    const segments = font.readUInt16BE(at + 6) / 2;
    const ends = at + 14;
    const starts = ends + segments * 2 + 2;
    const deltas = starts + segments * 2;
    const offsets = deltas + segments * 2;
    for (let s = 0; s < segments; s += 1) {
      const end = font.readUInt16BE(ends + s * 2);
      const start = font.readUInt16BE(starts + s * 2);
      const delta = font.readUInt16BE(deltas + s * 2);
      const offset = font.readUInt16BE(offsets + s * 2);
      for (let c = start; c <= end && c !== 0xffff; c += 1) {
        const glyph = offset === 0 ? (c + delta) & 0xffff : font.readUInt16BE(offsets + s * 2 + offset + (c - start) * 2);
        if (glyph !== 0) covered.add(c);
      }
    }
  }
  return covered;
}

test("the preview image's font is in the repo, with its license, and draws every character allowed through", () => {
  for (const weight of [400, 700]) {
    const covered = charactersIn(`public/fonts/atkinson-next-${weight}.ttf`);
    expect(covered.size).toBeGreaterThan(200);
    const missing: string[] = [];
    for (let c = 0x20; c < 0x2100; c += 1) {
      const character = String.fromCodePoint(c);
      if (/\s/u.test(character) && c !== 0x20 && c !== 0xa0) continue;
      if (drawable(`a${character}b`) === `a${character}b` && !covered.has(c)) missing.push(`U+${c.toString(16)}`);
    }
    expect(missing, `weight ${weight} can't draw these, so they would be sent to Google`).toEqual([]);
  }
  expect(readFileSync("public/fonts/OFL.txt", "utf8")).toContain("SIL OPEN FONT LICENSE");
});

test("anything the font can't draw is gone before the image renderer sees it", () => {
  expect(drawable("Tomás Herrera, Q4 forecast")).toBe("Tomás Herrera, Q4 forecast");
  expect(drawable("Прогноз Q4")).toBe("… Q4");
  expect(drawable("Launch 🚀 plan")).toBe("Launch … plan");
  expect(drawable("売上予測", "A receipt")).toBe("A receipt");
});

test("no page or build setting points at a font or script on another server", () => {
  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
  for (const file of walk("src").filter((f) => /\.(ts|tsx|mjs|css)$/.test(f))) {
    const text = readFileSync(file, "utf8");
    expect(text, `${file} loads fonts from Google`).not.toMatch(/next\/font\/google|fonts\.googleapis|fonts\.gstatic/);
  }
  // What the browser is told to load: nothing but this site.
  const css = walk(".next/static").filter((f) => f.endsWith(".css")).map((f) => readFileSync(f, "utf8")).join("");
  expect(css).not.toMatch(/url\(["']?https?:/);
});

test("drawing every page and preview reaches nothing outside this computer", async ({ request }) => {
  const paths = ["/", "/policy", "/rescue", "/receipts/r-1038", "/verify/r-1038", "/verify/r-1038/opengraph-image", "/verify/r-1039/opengraph-image"];
  for (const path of paths) expect((await request.get(path)).status(), path).toBe(200);
  expect(existsSync("desk-data-test/outside-calls.log"), "the watcher is running").toBe(true);
  expect(readFileSync("desk-data-test/outside-calls.log", "utf8").trim()).toBe("");
});
