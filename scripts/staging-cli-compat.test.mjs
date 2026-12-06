/**
 * Regression: staging schema scripts must use Supabase CLI v3 flags/config.
 * Run: node --test scripts/staging-cli-compat.test.mjs
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  STAGING_SUPABASE_CLI_SPEC,
  buildDbPushArgs,
  buildMigrationListArgs,
  redactSecrets,
  usesDeprecatedDbUrlFlag,
  usesRemoteDbUrlFlag,
} from "./staging/supabase-cli.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function read(rel) {
  return readFileSync(join(root, rel), "utf8");
}

describe("supabase/config.toml CLI v3 compatibility", () => {
  const toml = read("supabase/config.toml");

  it("uses [local_smtp] instead of [inbucket]", () => {
    assert.match(toml, /^\[local_smtp\]$/m);
    assert.doesNotMatch(toml, /^\[inbucket\]$/m);
  });
});

describe("staging CLI argv builders", () => {
  const sampleUrl = "postgresql://postgres.stageref:s3cret@db.stageref.supabase.co:5432/postgres";

  it("pins supabase@3.5.0 for staging scripts", () => {
    assert.equal(STAGING_SUPABASE_CLI_SPEC, "supabase@3.5.0");
  });

  it("dry-run push uses --remote=<url> and --dry-run, not --db-url", () => {
    const args = buildDbPushArgs({ dbUrl: sampleUrl, dryRun: true });
    assert.ok(usesRemoteDbUrlFlag(args));
    assert.equal(usesDeprecatedDbUrlFlag(args), false);
    assert.ok(args.includes("--dry-run"));
    assert.ok(args.includes("--yes"));
    assert.ok(args.includes(STAGING_SUPABASE_CLI_SPEC));
    assert.ok(args.some((a) => a === `--remote=${sampleUrl}`));
  });

  it("apply push uses --remote=<url> without --dry-run", () => {
    const args = buildDbPushArgs({ dbUrl: sampleUrl, dryRun: false });
    assert.ok(usesRemoteDbUrlFlag(args));
    assert.equal(usesDeprecatedDbUrlFlag(args), false);
    assert.equal(args.includes("--dry-run"), false);
  });

  it("migration list uses --remote=<url>", () => {
    const args = buildMigrationListArgs({ dbUrl: sampleUrl });
    assert.ok(usesRemoteDbUrlFlag(args));
    assert.equal(usesDeprecatedDbUrlFlag(args), false);
  });

  it("rejects non-postgres URLs without echoing secrets", () => {
    assert.throws(() => buildDbPushArgs({ dbUrl: "https://example.com" }), /postgres/);
  });
});

describe("secret redaction", () => {
  it("redacts password in postgres URLs", () => {
    const raw =
      'failed postgresql://postgres.abc:SuperSecretPass@db.abc.supabase.co:5432/postgres boom';
    const out = redactSecrets(raw);
    assert.match(out, /postgresql:\/\/postgres\.abc:\*\*\*@db\.abc\.supabase\.co/);
    assert.doesNotMatch(out, /SuperSecretPass/);
  });

  it("redacts JWT-shaped tokens", () => {
    const jwt =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
    const out = redactSecrets(`key=${jwt}`);
    assert.doesNotMatch(out, /eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9/);
    assert.match(out, /\[redacted-jwt\]/);
  });
});

describe("staging scripts source wiring", () => {
  it("dry-run and push scripts import CLI helpers and avoid --db-url", () => {
    const dry = read("scripts/dry-run-staging-schema.mjs");
    const push = read("scripts/push-staging-schema.mjs");
    assert.match(dry, /buildDbPushArgs/);
    assert.match(dry, /--remote=/);
    assert.doesNotMatch(dry, /["']--db-url["']/);
    assert.doesNotMatch(dry, /--db-url=/);
    assert.match(push, /buildDbPushArgs/);
    assert.match(push, /buildMigrationListArgs/);
    assert.doesNotMatch(push, /["']--db-url["']/);
    assert.doesNotMatch(push, /--db-url=/);
    assert.match(dry, /assertStagingTarget/);
    assert.match(push, /assertStagingTarget/);
    assert.match(push, /CONFIRM_STAGING_SCHEMA_PUSH|requireConfirmPush:\s*true/);
  });
});
