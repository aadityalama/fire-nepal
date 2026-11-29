-- Separate from read-only verification. Run only after POST_VERIFY_OK,
-- and only in an environment where PostgREST should reload.
-- Do not include this file in the read-only verification transaction.

notify pgrst, 'reload schema';
