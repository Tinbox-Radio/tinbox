CREATE TYPE "public"."stream_outcome" AS ENUM('ok', 'silent', 'down');--> statement-breakpoint
CREATE TABLE "stream" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"url" text NOT NULL,
	"check_every_s" integer DEFAULT 30 NOT NULL,
	"checked_at" timestamp with time zone,
	"check_outcome" "stream_outcome",
	"check_reason" text,
	"level_dbfs" double precision,
	"heard" jsonb,
	"bad_in_row" integer DEFAULT 0 NOT NULL,
	"bad_since" timestamp with time zone,
	"next_check_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stream_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "stream_name_key_filled" CHECK ("stream"."name_key" <> ''),
	CONSTRAINT "stream_url_is_web" CHECK ("stream"."url" ~ '^https?://'),
	CONSTRAINT "stream_check_every_range" CHECK ("stream"."check_every_s" between 15 and 3600),
	CONSTRAINT "stream_bad_in_row_counted" CHECK ("stream"."bad_in_row" >= 0),
	CONSTRAINT "stream_bad_run_has_start" CHECK (("stream"."bad_in_row" = 0) = ("stream"."bad_since" is null))
);
--> statement-breakpoint
ALTER TABLE "stream" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "stream" ADD CONSTRAINT "stream_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream" ADD CONSTRAINT "stream_station_fk" FOREIGN KEY ("org_id","station_id") REFERENCES "public"."station"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stream_station_name_key" ON "stream" USING btree ("org_id","station_id","name_key") WHERE "stream"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "stream_due_idx" ON "stream" USING btree ("next_check_at") WHERE "stream"."archived_at" is null;--> statement-breakpoint
CREATE POLICY "tenant" ON "stream" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "stream" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);