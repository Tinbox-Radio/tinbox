CREATE TABLE "day_log" (
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"day" date NOT NULL,
	"version" integer NOT NULL,
	"content_hash" text NOT NULL,
	"log" jsonb NOT NULL,
	"files" jsonb NOT NULL,
	"problems" jsonb NOT NULL,
	"built_at" timestamp with time zone NOT NULL,
	CONSTRAINT "day_log_pkey" PRIMARY KEY("org_id","station_id","day"),
	CONSTRAINT "day_log_version_positive" CHECK ("day_log"."version" >= 1),
	CONSTRAINT "day_log_hash_format" CHECK ("day_log"."content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "day_log_log_is_object" CHECK (jsonb_typeof("day_log"."log") = 'object'),
	CONSTRAINT "day_log_lists_are_arrays" CHECK (jsonb_typeof("day_log"."files") = 'array' and jsonb_typeof("day_log"."problems") = 'array')
);
--> statement-breakpoint
ALTER TABLE "day_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "station_playout" (
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"loudness_lufs" double precision NOT NULL,
	"peak_ceiling_dbtp" double precision NOT NULL,
	"emergency_category_id" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "station_playout_pkey" PRIMARY KEY("org_id","station_id"),
	CONSTRAINT "station_playout_loudness_range" CHECK ("station_playout"."loudness_lufs" between -40 and -5),
	CONSTRAINT "station_playout_ceiling_range" CHECK ("station_playout"."peak_ceiling_dbtp" between -20 and 0)
);
--> statement-breakpoint
ALTER TABLE "station_playout" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "day_log" ADD CONSTRAINT "day_log_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "day_log" ADD CONSTRAINT "day_log_station_fk" FOREIGN KEY ("org_id","station_id") REFERENCES "public"."station"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "station_playout" ADD CONSTRAINT "station_playout_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "station_playout" ADD CONSTRAINT "station_playout_station_fk" FOREIGN KEY ("org_id","station_id") REFERENCES "public"."station"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "station_playout" ADD CONSTRAINT "station_playout_category_fk" FOREIGN KEY ("org_id","emergency_category_id") REFERENCES "public"."category"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant" ON "day_log" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "day_log" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "station_playout" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "station_playout" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);