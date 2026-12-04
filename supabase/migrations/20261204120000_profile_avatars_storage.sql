-- Profile avatars Storage bucket (REVIEW ONLY — do not apply to production without approval).
-- Objects are keyed as: {user_id}/avatar.{ext}
-- Public read for display; writes mediated by authenticated API (service role) and RLS for direct client paths.
-- Existing user_profiles.avatar_url data URLs are preserved (no destructive UPDATE/DELETE).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'profile_avatars',
  'profile_avatars',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Public read
drop policy if exists profile_avatars_public_read on storage.objects;
create policy profile_avatars_public_read
  on storage.objects for select
  using (bucket_id = 'profile_avatars');

-- Authenticated users may upload/update/delete only under their own user_id folder
drop policy if exists profile_avatars_owner_insert on storage.objects;
create policy profile_avatars_owner_insert
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'profile_avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists profile_avatars_owner_update on storage.objects;
create policy profile_avatars_owner_update
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'profile_avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'profile_avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists profile_avatars_owner_delete on storage.objects;
create policy profile_avatars_owner_delete
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'profile_avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
