CREATE TYPE "public"."snmp_version" AS ENUM('v1', 'v2c');--> statement-breakpoint
CREATE TABLE "device" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"driver" text NOT NULL,
	"host" text NOT NULL,
	"port" integer DEFAULT 161 NOT NULL,
	"snmp_version" "snmp_version" DEFAULT 'v2c' NOT NULL,
	"community_sealed" text NOT NULL,
	"poll_every_s" integer DEFAULT 30 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "device_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "device_name_key_filled" CHECK ("device"."name_key" <> ''),
	CONSTRAINT "device_driver_filled" CHECK ("device"."driver" <> ''),
	CONSTRAINT "device_host_filled" CHECK ("device"."host" <> ''),
	CONSTRAINT "device_port_range" CHECK ("device"."port" between 1 and 65535),
	CONSTRAINT "device_poll_every_range" CHECK ("device"."poll_every_s" between 5 and 3600),
	CONSTRAINT "device_community_sealed" CHECK ("device"."community_sealed" <> '')
);
--> statement-breakpoint
ALTER TABLE "device" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP INDEX "alert_one_open_key";--> statement-breakpoint
ALTER TABLE "alert" ADD COLUMN "aspect" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "device" ADD CONSTRAINT "device_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device" ADD CONSTRAINT "device_station_fk" FOREIGN KEY ("org_id","station_id") REFERENCES "public"."station"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "device_station_name_key" ON "device" USING btree ("org_id","station_id","name_key") WHERE "device"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "device_station_idx" ON "device" USING btree ("org_id","station_id");--> statement-breakpoint
CREATE UNIQUE INDEX "alert_one_open_per_aspect_key" ON "alert" USING btree ("org_id","station_id","code","subject_id","aspect") WHERE "alert"."resolved_at" is null;--> statement-breakpoint
CREATE POLICY "tenant" ON "device" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "device" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);