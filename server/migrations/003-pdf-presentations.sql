ALTER TABLE assets
  ADD COLUMN page_count integer,
  DROP CONSTRAINT assets_mime_type_check,
  ADD CONSTRAINT assets_mime_type_check CHECK (
    (mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'image/gif') AND page_count IS NULL)
    OR (mime_type = 'application/pdf' AND page_count IS NOT NULL AND page_count BETWEEN 1 AND 1000)
  );
