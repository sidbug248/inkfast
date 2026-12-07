import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { execSync } from "node:child_process";
import { expect, test } from "@playwright/test";

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

test("no browser code can reach the engine, a database or a sample file", () => {
  const offenders = walk("src")
    .filter((path) => /\.(ts|tsx|mjs)$/.test(path))
    .filter((path) => /^["']use client["']/.test(readFileSync(path, "utf8").trimStart()))
    .filter((path) => {
      const code = readFileSync(path, "utf8");
      return /from "@\/engine|from "@data\/(?!policies)|from "node:|@\/lib\/sealing|@\/lib\/demo-salt/.test(code);
    });
  expect(offenders).toEqual([]);
});

test("nothing sent to a browser holds a sample receipt, a private value or a salt", () => {
  const receipts = JSON.parse(readFileSync("data/receipts.json", "utf8")) as Record<string, any>[]; // eslint-disable-line @typescript-eslint/no-explicit-any
  const rebuilt = JSON.parse(readFileSync("data/rescue.json", "utf8")).receipts as Record<string, any>[]; // eslint-disable-line @typescript-eslint/no-explicit-any
  const plain = JSON.parse(readFileSync("data/plain-language.json", "utf8")).receipts as Record<string, { outcome?: string; summary?: string }>;
  const secrets = [...receipts, ...rebuilt].flatMap((r) => [
    r.work.title,
    ...(Array.isArray(r.sources) ? r.sources.flatMap((s: { title: string; url?: string }) => [s.title, s.url ?? ""]) : []),
    r.outcome?.summary ?? "",
    plain[r.id]?.outcome ?? "",
  ]);
  const wanted = [...new Set(secrets.filter(Boolean))];
  expect(wanted.length).toBeGreaterThan(40);

  const files = walk(join(".next", "static")).filter((path) => /\.(js|css|json)$/.test(path));
  expect(files.length).toBeGreaterThan(3);
  const leaks: string[] = [];
  for (const file of files) {
    const body = readFileSync(file, "utf8");
    for (const secret of wanted) if (body.includes(secret)) leaks.push(`${secret} in ${file}`);
    if (/larkmoor-demo-salt|stamp_salts/.test(body)) leaks.push(`salt code in ${file}`);
  }
  expect(leaks).toEqual([]);
});

test("the data folders can never be committed", () => {
  for (const path of ["desk-data/desk.db", "desk-data/backups/desk-2026-11-08T120000Z.db", "desk-data-test/demo.db"]) {
    expect(execSync(`git check-ignore "${path}"`, { encoding: "utf8" }).trim()).toBe(path);
  }
});
