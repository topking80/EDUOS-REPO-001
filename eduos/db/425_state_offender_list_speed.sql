-- VISIT-01, the state offender list (422): the same rule, worked out once for a query instead of once for each of a
-- state's tens of thousands of names. A visitor's name check took seven times longer without this.
ALTER POLICY owner_only ON state_offender_entries USING ((SELECT eduos_is_table_owner())) WITH CHECK ((SELECT eduos_is_table_owner()));
