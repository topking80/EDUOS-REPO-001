-- APP-09 (1.2a): a hold moves queued -> ready -> fulfilled, or is cancelled
-- while queued or ready. The database keeps that order and sets the times,
-- so a direct UPDATE cannot skip a step or rewrite whose hold it is.
CREATE FUNCTION eduos_library_reservation_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF eduos_is_table_owner() OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'queued' OR NEW.ready_at IS NOT NULL OR NEW.fulfilled_at IS NOT NULL THEN
      RAISE EXCEPTION 'a hold starts queued' USING ERRCODE = '23514';
    END IF;
    NEW.created_at = now();
    RETURN NEW;
  END IF;
  IF NOT ((OLD.status = 'queued' AND NEW.status IN ('ready', 'cancelled'))
       OR (OLD.status = 'ready' AND NEW.status IN ('fulfilled', 'cancelled'))) THEN
    RAISE EXCEPTION 'invalid hold transition' USING ERRCODE = '23514';
  END IF;
  NEW.ready_at = CASE WHEN NEW.status = 'ready' THEN now() ELSE OLD.ready_at END;
  NEW.fulfilled_at = CASE WHEN NEW.status = 'fulfilled' THEN now() ELSE OLD.fulfilled_at END;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION eduos_library_reservation_guard() FROM PUBLIC;
CREATE TRIGGER library_reservations_guard BEFORE INSERT OR UPDATE ON library_reservations
  FOR EACH ROW EXECUTE FUNCTION eduos_library_reservation_guard();

CREATE POLICY library_reservation_update ON library_reservations AS RESTRICTIVE FOR UPDATE
  USING (eduos_is_table_owner() OR eduos_library_staff(school_id, true))
  WITH CHECK (eduos_is_table_owner() OR eduos_library_staff(school_id, true));
