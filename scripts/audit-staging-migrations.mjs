#!/usr/bin/env node
/**
 * Static audit of supabase/migrations for a fresh staging database.
 * No network. No secrets. Does not apply SQL.
 *
 * Usage: node scripts/audit-staging-migrations.mjs
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getRepoRoot } from "./load-dotenv-local.mjs";

const root = getRepoRoot();
const dir = join(root, "supabase", "migrations");
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort();

const byTs = new Map();
for (const f of files) {
  const ts = f.slice(0, 14);
  if (!byTs.has(ts)) byTs.set(ts, []);
  byTs.get(ts).push(f);
}
const dupTs = [...byTs.entries()].filter(([, v]) => v.length > 1);

const findings = {
  duplicateTimestamps: dupTs.map(([ts, names]) => ({ ts, names })),
  dropDatabase: [],
  dropSchemaCascade: [],
  truncate: [],
  deleteWithoutWhere: [],
  dropTable: [],
  disableRls: [],
  grantAllToAnonOrPublic: [],
  hardcodedProductionRef: [],
  insertSeedLikeRows: [],
};

const PROD_REF = "mnxxcewvgnohsavojdzu";

for (const f of files) {
  const text = readFileSync(join(dir, f), "utf8");
  const lower = text.toLowerCase();

  if (/\bdrop\s+database\b/i.test(text)) findings.dropDatabase.push(f);
  if (/\bdrop\s+schema\b[\s\S]{0,80}\bcascade\b/i.test(text)) findings.dropSchemaCascade.push(f);
  if (/\btruncate\b/i.test(text)) findings.truncate.push(f);
  if (/\bdisable\s+row\s+level\s+security\b/i.test(text)) findings.disableRls.push(f);
  if (/\bdrop\s+table\b/i.test(text)) findings.dropTable.push(f);
  if (/\bgrant\s+all\b[\s\S]{0,120}\bto\s+(public|anon)\b/i.test(text)) {
    findings.grantAllToAnonOrPublic.push(f);
  }
  if (lower.includes(PROD_REF)) findings.hardcodedProductionRef.push(f);

  // DELETE FROM ... without WHERE (ignore comments roughly)
  const sqlNoLineComments = text
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");
  const deleteMatches = sqlNoLineComments.match(/\bdelete\s+from\s+[a-z0-9_."]+/gi) || [];
  for (const m of deleteMatches) {
    const idx = sqlNoLineComments.toLowerCase().indexOf(m.toLowerCase());
    const window = sqlNoLineComments.slice(idx, idx + 400);
    if (!/\bwhere\b/i.test(window.split(";")[0] || "")) {
      findings.deleteWithoutWhere.push(f);
      break;
    }
  }

  // Large INSERT value blocks that look like seed dumps (heuristic)
  if (/\binsert\s+into\b/i.test(text) && (text.match(/\binsert\s+into\b/gi) || []).length >= 5) {
    findings.insertSeedLikeRows.push(f);
  }
}

const blockers = [];
if (findings.duplicateTimestamps.length) {
  blockers.push(
    `Duplicate migration timestamps: ${findings.duplicateTimestamps
      .map((d) => `${d.ts} (${d.names.join(", ")})`)
      .join("; ")}`,
  );
}
for (const f of findings.dropDatabase) blockers.push(`DROP DATABASE in ${f}`);
for (const f of findings.dropSchemaCascade) blockers.push(`DROP SCHEMA CASCADE in ${f}`);
for (const f of findings.truncate) blockers.push(`TRUNCATE in ${f}`);
for (const f of findings.deleteWithoutWhere) blockers.push(`DELETE without WHERE in ${f}`);
for (const f of findings.disableRls) blockers.push(`DISABLE ROW LEVEL SECURITY in ${f}`);
for (const f of findings.grantAllToAnonOrPublic) blockers.push(`GRANT ALL to anon/PUBLIC in ${f}`);
for (const f of findings.hardcodedProductionRef) {
  blockers.push(`Hardcoded production project ref in ${f}`);
}

console.log(`Audited ${files.length} migration files in supabase/migrations`);
console.log(`First: ${files[0]}`);
console.log(`Last:  ${files[files.length - 1]}`);
console.log("\n--- Blockers (must be empty before staging push) ---");
if (!blockers.length) console.log("(none)");
else blockers.forEach((b) => console.log(`BLOCKER  ${b}`));

console.log("\n--- Notes (non-blocking for fresh staging) ---");
console.log(`DROP TABLE statements: ${findings.dropTable.length} file(s) — review if unexpected`);
if (findings.dropTable.length) findings.dropTable.forEach((f) => console.log(`  - ${f}`));
console.log(
  `Multi-INSERT heuristic hits: ${findings.insertSeedLikeRows.length} (seed.sql is separate/empty)`,
);
console.log(
  "Expected: CREATE TABLE / ALTER / RLS / storage policies; Auth users table referenced via auth.users (exists on hosted Supabase).",
);
console.log(
  "Fresh staging compatibility: migrations are ordered by timestamp; objects use IF NOT EXISTS / ADD COLUMN IF NOT EXISTS in most places.",
);

if (blockers.length) {
  console.error("\nAUDIT FAILED — fix blockers before dry-run/apply.");
  process.exit(1);
}
console.log("\nAUDIT PASSED — safe to proceed to credentialed verify + dry-run (still no apply).");
process.exit(0);
