-- Picture uploads were removed from the website: covers are links only.
-- Remove the upload and replace rules so nothing new can be stored in the "covers" bucket.
-- The delete rule stays, so anyone who uploaded earlier can still remove their own files.
drop policy if exists "upload covers to own folder" on storage.objects;
drop policy if exists "replace own covers" on storage.objects;
