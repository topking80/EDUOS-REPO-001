-- Keep the original proposal separate from editable district metadata.
ALTER TABLE learning_resources
  ADD COLUMN manifest_id text,
  ADD COLUMN entry_id text,
  ADD COLUMN provenance jsonb,
  ADD UNIQUE (district_id, manifest_id, entry_id),
  ADD CONSTRAINT resource_manifest_complete CHECK (
    num_nonnulls(manifest_id, entry_id, provenance) = 0 OR (
      num_nonnulls(manifest_id, entry_id, provenance) = 3
      AND manifest_id = 'social-studies' AND entry_id ~ '^[a-z0-9-]{1,80}$'
      AND provenance ?& ARRAY['title','url','rights','rightsUrl','checked','note','subject','license','status','use']
      AND (provenance->>'status' = 'proposed' AND provenance->>'source' = 'National Archives'
        AND provenance->>'checked' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        AND pg_input_is_valid(provenance->>'checked', 'date')
        AND (provenance->>'use' = 'link_only' OR
          (provenance->>'use' = 'redistributable' AND provenance->>'license' = 'Public domain'))) IS TRUE
    )
  );
