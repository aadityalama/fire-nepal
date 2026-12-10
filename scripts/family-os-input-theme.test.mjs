/**
 * Regression: Family OS premium input theme tokens + anti-patterns.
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

test("FAMILY_INPUT_THEME dark tokens match acceptance colors", async () => {
  const mod = await import("../src/components/family-module/ui/family-input-theme.ts");
  const dark = mod.FAMILY_INPUT_THEME.dark;
  assert.equal(dark.background, "#102C24");
  assert.equal(dark.text, "#FFFFFF");
  assert.equal(dark.placeholder, "#8FAFA3");
  assert.equal(dark.border, "#365C4D");
  assert.equal(dark.focusBorder, "#B9EF82");
  assert.equal(dark.modalBackground, "#071D17");
  assert.equal(dark.label, "#A2C6B8");
  assert.equal(dark.caret, "#FFFFFF");
});

test("familyControlClass dark mode emits premium emerald field classes", async () => {
  const { familyControlClass } = await import("../src/components/family-module/ui/family-input-theme.ts");
  const cls = familyControlClass(false);
  assert.match(cls, /bg-\[#102C24\]/);
  assert.match(cls, /text-white/);
  assert.match(cls, /placeholder:text-\[#8FAFA3\]/);
  assert.match(cls, /border-\[#365C4D\]/);
  assert.match(cls, /focus:border-\[#B9EF82\]/);
  assert.match(cls, /caret-white/);
  assert.match(cls, /family-os-control/);
});

test("familyControlClass light mode keeps readable light fields", async () => {
  const { familyControlClass } = await import("../src/components/family-module/ui/family-input-theme.ts");
  const cls = familyControlClass(true);
  assert.match(cls, /bg-white/);
  assert.match(cls, /text-slate-900/);
  assert.doesNotMatch(cls, /bg-\[#102C24\]/);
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

test("globals.css scopes Family OS autofill + color-scheme under .family-module-root", () => {
  const css = fs.readFileSync(path.join(root, "app/globals.css"), "utf8");
  assert.match(css, /\.family-module-root\s*\{/);
  assert.match(css, /--family-os-input-bg:\s*#102c24/i);
  assert.match(css, /\.family-module-root \.family-os-control:-webkit-autofill/);
  assert.match(css, /color-scheme:\s*dark/);
  assert.match(css, /html\[data-fire-theme="light"\] \.family-module-root/);
});
