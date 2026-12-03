-- raw-sql: hand-written: the audit log's hash chain, its guard and the sign-in entry (ADR 0024).
-- The hash of an entry: SHA-256 (hex) over a JSON array of every column and the previous hash.
-- The time is taken as microseconds since the epoch, so the session time zone does not matter.
CREATE FUNCTION audit_row_hash(
	p_seq bigint,
	p_id uuid,
	p_at timestamptz,
	p_actor_kind text,
	p_actor_id text,
	p_action text,
	p_target_kind text,
	p_target_id text,
	p_metadata jsonb,
	p_ip inet,
	p_user_agent text,
	p_request_id text,
	p_prev_hash text
) RETURNS text LANGUAGE sql STABLE PARALLEL SAFE AS $$
	SELECT encode(sha256(convert_to(jsonb_build_array(
		p_seq,
		p_id,
		(extract(epoch FROM p_at) * 1000000)::bigint,
		p_actor_kind,
		p_actor_id,
		p_action,
		p_target_kind,
		p_target_id,
		p_metadata,
		p_ip::text,
		p_user_agent,
		p_request_id,
		p_prev_hash
	)::text, 'UTF8')), 'hex')
$$;
--> statement-breakpoint
-- raw-sql: appends are serialised by the transaction-level advisory lock AUDIT_LOCK
-- (#lib/server/audit/chain.ts), held until commit, so the chain is linear across instances. Only
-- READ COMMITTED sees the entry another transaction committed while this one waited for the lock.
CREATE FUNCTION audit_log_append() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
	previous text;
BEGIN
	IF current_setting('transaction_isolation') <> 'read committed' THEN
		RAISE EXCEPTION 'audit entries can only be appended in READ COMMITTED transactions'
			USING ERRCODE = 'invalid_transaction_state';
	END IF;
	PERFORM pg_advisory_xact_lock(8388077803380304642);
	SELECT hash INTO previous FROM public.audit_log ORDER BY seq DESC LIMIT 1;
	NEW.seq := nextval('public.audit_log_seq');
	NEW.prev_hash := coalesce(previous, repeat('0', 64));
	NEW.hash := public.audit_row_hash(
		NEW.seq, NEW.id, NEW.at, NEW.actor_kind, NEW.actor_id, NEW.action, NEW.target_kind,
		NEW.target_id, NEW.metadata, NEW.ip, NEW.user_agent, NEW.request_id, NEW.prev_hash
	);
	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER audit_log_append BEFORE INSERT ON audit_log
	FOR EACH ROW EXECUTE FUNCTION audit_log_append();
--> statement-breakpoint
-- raw-sql: the log is append-only, even for a login that owns the table: no UPDATE or TRUNCATE,
-- and DELETE only by the purge login.
CREATE FUNCTION audit_log_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'DELETE' AND EXISTS (
		SELECT 1 FROM public.audit_purge_login WHERE login = current_user
	) THEN
		RETURN NULL;
	END IF;
	RAISE EXCEPTION 'the audit log is append-only: % is not allowed for %', TG_OP, current_user
		USING ERRCODE = 'insufficient_privilege';
END
$$;
--> statement-breakpoint
CREATE TRIGGER audit_log_guard BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_log
	FOR EACH STATEMENT EXECUTE FUNCTION audit_log_guard();
--> statement-breakpoint
-- raw-sql: better-auth creates sessions itself, outside the app's transactions; a session is
-- created only by signing in, so its insert writes the sign-in entry in the same transaction.
-- An address that is not a valid IP address is left out.
CREATE FUNCTION audit_session_login() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
	address inet;
BEGIN
	BEGIN
		address := nullif(NEW.ip_address, '')::inet;
	EXCEPTION WHEN invalid_text_representation THEN
		address := NULL;
	END;
	INSERT INTO public.audit_log (at, actor_kind, actor_id, action, target_kind, target_id, ip, user_agent)
	VALUES (
		NEW.created_at, 'user', NEW.user_id::text, 'core:auth.login', 'session', NEW.id::text,
		address, nullif(NEW.user_agent, '')
	);
	RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER audit_session_login AFTER INSERT ON session
	FOR EACH ROW EXECUTE FUNCTION audit_session_login();
