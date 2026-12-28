-- raw-sql: moves the CalDAV accounts to the columns every calendar service uses; each secret stays sealed as it is.
UPDATE "plugin_builtin_calendar"."account" SET
	"provider" = 'builtin:calendar/caldav',
	"values" = jsonb_build_object('serverUrl', "server_url", 'username', "username"),
	"secrets" = jsonb_build_object('password', "sealed_password");
