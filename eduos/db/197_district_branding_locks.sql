-- UI-02: district administrators may lock selected branding fields for all schools.
ALTER TABLE branding_profiles
  ADD COLUMN locked_fields text[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT branding_locked_fields_allowed CHECK (
    locked_fields <@ ARRAY['mascotName','motto','primary','secondary','accent','font','appAppearance','mascotUploadId','tiles']::text[]
    AND (school_id IS NULL OR cardinality(locked_fields) = 0)
  );
