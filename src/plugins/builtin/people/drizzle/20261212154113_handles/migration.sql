-- raw-sql: a handle never changes once claimed (Q20), and a person or group row names its claim.
CREATE FUNCTION "plugin_builtin_people"."handle_is_immutable"() RETURNS trigger AS $$
BEGIN
	IF NEW.handle IS DISTINCT FROM OLD.handle THEN
		RAISE EXCEPTION 'a handle cannot be changed' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "person_handle_immutable" BEFORE UPDATE OF "handle" ON "plugin_builtin_people"."person"
	FOR EACH ROW EXECUTE FUNCTION "plugin_builtin_people"."handle_is_immutable"();
--> statement-breakpoint
CREATE TRIGGER "people_group_handle_immutable" BEFORE UPDATE OF "handle" ON "plugin_builtin_people"."people_group"
	FOR EACH ROW EXECUTE FUNCTION "plugin_builtin_people"."handle_is_immutable"();
--> statement-breakpoint
-- raw-sql: a claim is never changed or reassigned; the owner columns and the handle stay as written.
CREATE FUNCTION "plugin_builtin_people"."handle_claim_is_final"() RETURNS trigger AS $$
BEGIN
	RAISE EXCEPTION 'a handle claim cannot be changed' USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "handle_claim_final" BEFORE UPDATE ON "plugin_builtin_people"."handle_claim"
	FOR EACH ROW EXECUTE FUNCTION "plugin_builtin_people"."handle_claim_is_final"();
