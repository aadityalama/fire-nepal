/**
 * Staging target guard unit tests (no network, no secrets required).
 * Run: node --test scripts/staging-target-guard.test.mjs
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assertStagingTarget,
  parseSupabaseProjectRef,
} from "./staging/assert-staging-target.mjs";

describe("parseSupabaseProjectRef", () => {
  it("parses project URL and db host", () => {
    assert.equal(parseSupabaseProjectRef("https://abcd1234.supabase.co"), "abcd1234");
    assert.equal(parseSupabaseProjectRef("https://db.abcd1234.supabase.co"), "abcd1234");
  });
});

describe("assertStagingTarget", () => {
  const base = {
    FIRE_NEPAL_DB_TARGET: "staging",
    STAGING_SUPABASE_PROJECT_REF: "stageref001",
    STAGING_SUPABASE_URL: "https://stageref001.supabase.co",
    STAGING_SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.staginganonkeyvalue",
    STAGING_SUPABASE_SERVICE_ROLE_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.stagingservicekey",
    STAGING_SUPABASE_DB_URL:
      "postgresql://postgres.stageref001:secret@db.stageref001.supabase.co:5432/postgres",
    FIRE_NEPAL_PRODUCTION_SUPABASE_REF: "prodref0001",
  };

  it("passes for distinct staging vs production refs", () => {
    const r = assertStagingTarget(base, { requireConfirmPush: false });
    assert.equal(r.ok, true);
  });

  it("refuses production target label", () => {
    const r = assertStagingTarget({ ...base, FIRE_NEPAL_DB_TARGET: "production" });
    assert.equal(r.ok, false);
  });

  it("refuses when staging ref equals production ref", () => {
    const r = assertStagingTarget({
      ...base,
      FIRE_NEPAL_PRODUCTION_SUPABASE_REF: "stageref001",
    });
    assert.equal(r.ok, false);
  });

  it("refuses default production ref mnxxcewvgnohsavojdzu when used as staging", () => {
    const r = assertStagingTarget({
      ...base,
      STAGING_SUPABASE_PROJECT_REF: "mnxxcewvgnohsavojdzu",
      STAGING_SUPABASE_URL: "https://mnxxcewvgnohsavojdzu.supabase.co",
      STAGING_SUPABASE_DB_URL:
        "postgresql://postgres.mnxxcewvgnohsavojdzu:secret@db.mnxxcewvgnohsavojdzu.supabase.co:5432/postgres",
      // omit override so default production blocklist applies
      FIRE_NEPAL_PRODUCTION_SUPABASE_REF: "",
    });
    assert.equal(r.ok, false);
  });

  it("requires confirm token for push", () => {
    const r = assertStagingTarget(base, { requireConfirmPush: true });
    assert.equal(r.ok, false);
    const r2 = assertStagingTarget(
      { ...base, CONFIRM_STAGING_SCHEMA_PUSH: "I_UNDERSTAND_STAGING_ONLY" },
      { requireConfirmPush: true },
    );
    assert.equal(r2.ok, true);
  });
});
