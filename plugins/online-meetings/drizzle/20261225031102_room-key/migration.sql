-- The schema itself is created by the host when it provisions the plugin.
CREATE TABLE "plugin_tingbok_online-meetings"."room_key" (
	"single" boolean PRIMARY KEY DEFAULT true,
	"sealed" text NOT NULL,
	CONSTRAINT "room_key_single" CHECK ("single")
);
