-- The initial schema created the tables and RLS policies but never granted
-- table privileges to the Data API roles. This project does not auto-expose
-- new public tables, so every PostgREST request failed with
-- 42501 "permission denied for table photos" (HTTP 403) before RLS ran.
--
-- Grants only open the door to the table; the existing RLS policies still
-- decide which rows each user may read or write. anon gets nothing: no
-- policies target it, and photos/comments are for signed-in users only.

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.photos TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.comments TO authenticated;

-- Server-side jobs (e.g. AI descriptions) use the service role, which
-- bypasses RLS but still needs table privileges.
GRANT ALL ON TABLE public.photos TO service_role;
GRANT ALL ON TABLE public.comments TO service_role;
