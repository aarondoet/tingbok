-- raw-sql: better-auth creates sessions outside the app's transactions. A session is created only by
-- signing in, so its insert records the sign-in event (core:auth.login) in the same transaction, as the
-- sign-in audit entry does. The dispatcher delivers it after commit (ADR 0033).
CREATE FUNCTION outbox_session_login() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	INSERT INTO public.event_outbox (name, payload)
	VALUES ('core:auth.login', jsonb_build_object('userId', NEW.user_id::text, 'sessionId', NEW.id::text));
	RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER outbox_session_login AFTER INSERT ON session
	FOR EACH ROW EXECUTE FUNCTION outbox_session_login();
