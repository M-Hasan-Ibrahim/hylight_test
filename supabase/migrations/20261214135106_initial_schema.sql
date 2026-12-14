CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA extensions;

-- Photos table
CREATE TABLE public.photos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    storage_path TEXT NOT NULL UNIQUE,

    latitude DOUBLE PRECISION NOT NULL
        CHECK (latitude BETWEEN -90 AND 90),

    longitude DOUBLE PRECISION NOT NULL
        CHECK (longitude BETWEEN -180 AND 180),

    location extensions.geography(Point, 4326)
        GENERATED ALWAYS AS (
            extensions.ST_SetSRID(
                extensions.ST_MakePoint(longitude, latitude),
                4326
            )::extensions.geography
        ) STORED,

    ai_description TEXT,
    ai_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (ai_status IN ('pending', 'completed', 'failed')),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Comments table
CREATE TABLE public.comments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    photo_id UUID NOT NULL REFERENCES public.photos(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    content TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 2000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX photos_location_idx
    ON public.photos USING GIST (location);

CREATE INDEX photos_user_id_idx
    ON public.photos (user_id);

CREATE INDEX photos_created_at_idx
    ON public.photos (created_at DESC);

CREATE INDEX comments_photo_id_idx
    ON public.comments (photo_id, created_at);

-- Enable Row Level Security
ALTER TABLE public.photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;

-- Photos policies
CREATE POLICY "Authenticated users can view photos"
ON public.photos FOR SELECT TO authenticated
USING (true);

CREATE POLICY "Users can upload their own photos"
ON public.photos FOR INSERT TO authenticated
WITH CHECK ((SELECT auth.uid()) = user_id);

CREATE POLICY "Users can update their own photos"
ON public.photos FOR UPDATE TO authenticated
USING ((SELECT auth.uid()) = user_id)
WITH CHECK ((SELECT auth.uid()) = user_id);

CREATE POLICY "Users can delete their own photos"
ON public.photos FOR DELETE TO authenticated
USING ((SELECT auth.uid()) = user_id);

-- Comments policies
CREATE POLICY "Authenticated users can view comments"
ON public.comments FOR SELECT TO authenticated
USING (true);

CREATE POLICY "Users can add comments"
ON public.comments FOR INSERT TO authenticated
WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND EXISTS (
        SELECT 1 FROM public.photos p
        WHERE p.id = photo_id
    )
);

CREATE POLICY "Users can update their own comments"
ON public.comments FOR UPDATE TO authenticated
USING ((SELECT auth.uid()) = user_id)
WITH CHECK ((SELECT auth.uid()) = user_id);

CREATE POLICY "Users can delete their own comments"
ON public.comments FOR DELETE TO authenticated
USING ((SELECT auth.uid()) = user_id);

-- Private image storage bucket
INSERT INTO storage.buckets (
    id,
    name,
    public,
    file_size_limit,
    allowed_mime_types
)
VALUES (
    'photos',
    'photos',
    false,
    26214400,
    ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
    public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Storage policies
CREATE POLICY "Authenticated users can view photos"
ON storage.objects FOR SELECT TO authenticated
USING (bucket_id = 'photos');

CREATE POLICY "Users can upload their own images"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
    bucket_id = 'photos'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
);

CREATE POLICY "Users can update their own images"
ON storage.objects FOR UPDATE TO authenticated
USING (
    bucket_id = 'photos'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
)
WITH CHECK (
    bucket_id = 'photos'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
);

CREATE POLICY "Users can delete their own images"
ON storage.objects FOR DELETE TO authenticated
USING (
    bucket_id = 'photos'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
);

-- Map query: return photos within the visible geographical boundaries
CREATE OR REPLACE FUNCTION public.get_photos_in_bounds(
    p_west DOUBLE PRECISION,
    p_south DOUBLE PRECISION,
    p_east DOUBLE PRECISION,
    p_north DOUBLE PRECISION,
    p_limit INTEGER DEFAULT 500
)
RETURNS TABLE (
    id UUID,
    user_id UUID,
    storage_path TEXT,
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    ai_description TEXT,
    created_at TIMESTAMPTZ
)
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT
        p.id,
        p.user_id,
        p.storage_path,
        p.latitude,
        p.longitude,
        p.ai_description,
        p.created_at
    FROM public.photos p
    WHERE extensions.ST_Intersects(
        p.location,
        extensions.ST_MakeEnvelope(
            p_west, p_south, p_east, p_north, 4326
        )::extensions.geography
    )
    ORDER BY p.created_at DESC
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 500), 1), 1000);
$$;

GRANT EXECUTE ON FUNCTION public.get_photos_in_bounds(
    DOUBLE PRECISION,
    DOUBLE PRECISION,
    DOUBLE PRECISION,
    DOUBLE PRECISION,
    INTEGER
) TO authenticated;
