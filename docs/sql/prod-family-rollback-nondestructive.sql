-- This file used to drop every family table and called that non-destructive.
-- It no longer does. Running it is a blocker so the old path cannot delete data.
--
-- Safe, data-preserving rollback:
--   docs/sql/prod-family-rollback-safe-feature.sql
-- Explicit destructive rollback (separate approval and a verified backup):
--   docs/sql/prod-family-rollback-destructive.sql

do $refuse$
begin
  raise exception
    'REFUSING legacy rollback. Use prod-family-rollback-safe-feature.sql or prod-family-rollback-destructive.sql';
end;
$refuse$;
