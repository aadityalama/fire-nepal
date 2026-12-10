/**
 * Regression: Family OS input theme matches Budget Name field + anti-patterns.
 * Run: npx tsx --test scripts/family-os-input-theme.test.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

function walk(dir, acc = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, acc);
    else if (ent.name.endsWith(".tsx") || ent.name.endsWith(".ts") || ent.name.endsWith(".css")) acc.push(p);
  }
  return acc;
}

test("Budget Name reference classes still exist in Budget Planner", () => {
  const budgetPage = fs.readFileSync(path.join(root, "app/budget/page.tsx"), "utf8");
  assert.match(budgetPage, /Budget Name/);
  assert.match(
    budgetPage,
    /rounded-2xl border border-white\/10 bg-black\/20[\s\S]*?placeholder:text-emerald-100\/28 focus:border-emerald-300\/45/,
  );
});

test("FAMILY_INPUT_THEME dark tokens mirror Budget Name field", async () => {
  const mod = await import("../src/components/family-module/ui/family-input-theme.ts");
  const dark = mod.FAMILY_INPUT_THEME.dark;
  assert.equal(dark.background, "rgba(0, 0, 0, 0.2)");
  assert.equal(dark.text, "#FFFFFF");
  assert.equal(dark.placeholder, "rgba(209, 250, 229, 0.28)");
  assert.equal(dark.border, "rgba(255, 255, 255, 0.1)");
  assert.equal(dark.focusBorder, "rgba(110, 231, 183, 0.45)");
  assert.equal(dark.caret, "#FFFFFF");
});

test("familyControlClass dark mode matches Budget Name classes (no lime ring)", async () => {
  const { familyControlClass } = await import("../src/components/family-module/ui/family-input-theme.ts");
  const cls = familyControlClass(false);
  assert.match(cls, /bg-black\/20/);
  assert.match(cls, /border-white\/10/);
  assert.match(cls, /rounded-2xl/);
  assert.match(cls, /text-white/);
  assert.match(cls, /placeholder:text-emerald-100\/28/);
  assert.match(cls, /focus:border-emerald-300\/45/);
  assert.match(cls, /min-h-\[54px\]/);
  assert.doesNotMatch(cls, /focus:ring/);
  assert.doesNotMatch(cls, /#B9EF82|#102C24|#365C4D/);
  assert.match(cls, /family-os-control/);
});

test("familyControlClass light mode keeps readable light fields", async () => {
  const { familyControlClass } = await import("../src/components/family-module/ui/family-input-theme.ts");
  const cls = familyControlClass(true);
  assert.match(cls, /bg-white/);
  assert.match(cls, /text-slate-900/);
  assert.doesNotMatch(cls, /bg-black\/20/);
  assert.doesNotMatch(cls, /focus:ring/);
});

test("no bare boolean light prop on Family form controls (forces light mode)", () => {
  const files = walk(path.join(root, "src/components/family-module")).concat(
    walk(path.join(root, "src/components/family-household")),
  );
  const re = /<(Family(?:Input|Select|Textarea|FieldLabel|FileInput))\s+light(?!={)/g;
  const offenders = [];
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    let m;
    while ((m = re.exec(text))) {
      offenders.push(`${path.relative(root, file)}: <${m[1]} light>`);
    }
  }
  assert.deepEqual(offenders, []);
});

test("globals.css Family OS tokens match Budget Name (no lime focus ring var)", () => {
  const css = fs.readFileSync(path.join(root, "app/globals.css"), "utf8");
  assert.match(css, /\.family-module-root\s*\{/);
  assert.match(css, /--family-os-input-bg:\s*rgba\(0,\s*0,\s*0,\s*0\.2\)/);
  assert.match(css, /--family-os-input-focus:\s*rgba\(110,\s*231,\s*183,\s*0\.45\)/);
  assert.doesNotMatch(css, /--family-os-input-focus:\s*#b9ef82/i);
  assert.doesNotMatch(css, /--family-os-focus-ring/);
  assert.match(css, /\.family-module-root \.family-os-control:-webkit-autofill/);
  assert.match(css, /html\[data-fire-theme="light"\] \.family-module-root/);
});
