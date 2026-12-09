CREATE TYPE "public"."feed_check_outcome" AS ENUM('new', 'unchanged', 'failed', 'refused');--> statement-breakpoint
CREATE TYPE "public"."feed_fallback" AS ENUM('skip', 'item', 'stale');--> statement-breakpoint
CREATE TYPE "public"."feed_fresh_rule" AS ENUM('any', 'max_age', 'same_day');--> statement-breakpoint
CREATE TYPE "public"."edition_origin" AS ENUM('fetch', 'upload');--> statement-breakpoint
CREATE TABLE "feed_edition" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"feed_id" text NOT NULL,
	"media_file_id" text NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"origin" "edition_origin" NOT NULL,
	"uploaded_by" text,
	"file_name" text,
	"source_modified_at" timestamp with time zone,
	CONSTRAINT "feed_edition_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "feed_edition_uploader_matches" CHECK ("feed_edition"."uploaded_by" is null or "feed_edition"."origin" = 'upload')
);
--> statement-breakpoint
ALTER TABLE "feed_edition" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "feed" ADD COLUMN "source" jsonb DEFAULT '{"kind":"upload"}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "feed" ADD COLUMN "source_secret" text;--> statement-breakpoint
ALTER TABLE "feed" ADD COLUMN "check_every_min" integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "feed" ADD COLUMN "fresh_rule" "feed_fresh_rule" DEFAULT 'any' NOT NULL;--> statement-breakpoint
ALTER TABLE "feed" ADD COLUMN "max_age_min" integer;--> statement-breakpoint
ALTER TABLE "feed" ADD COLUMN "lead_min" integer DEFAULT 15 NOT NULL;--> statement-breakpoint
ALTER TABLE "feed" ADD COLUMN "fallback" "feed_fallback" DEFAULT 'skip' NOT NULL;--> statement-breakpoint
ALTER TABLE "feed" ADD COLUMN "fallback_item_id" text;--> statement-breakpoint
ALTER TABLE "feed" ADD COLUMN "checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "feed" ADD COLUMN "check_outcome" "feed_check_outcome";--> statement-breakpoint
ALTER TABLE "feed" ADD COLUMN "check_error" text;--> statement-breakpoint
ALTER TABLE "feed" ADD COLUMN "failures_in_row" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "feed" ADD COLUMN "failing_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "feed" ADD COLUMN "next_check_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "feed" ADD COLUMN "source_state" jsonb;--> statement-breakpoint
ALTER TABLE "feed_edition" ADD CONSTRAINT "feed_edition_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feed_edition" ADD CONSTRAINT "feed_edition_feed_fk" FOREIGN KEY ("org_id","station_id","feed_id") REFERENCES "public"."feed"("org_id","station_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feed_edition" ADD CONSTRAINT "feed_edition_media_file_fk" FOREIGN KEY ("org_id","media_file_id") REFERENCES "public"."media_file"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "feed_edition_feed_received_idx" ON "feed_edition" USING btree ("org_id","feed_id","received_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "feed" ADD CONSTRAINT "feed_fallback_item_fk" FOREIGN KEY ("org_id","fallback_item_id") REFERENCES "public"."item"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feed" ADD CONSTRAINT "feed_source_kind_known" CHECK (jsonb_typeof("feed"."source") = 'object' and "feed"."source"->>'kind' in ('upload', 'http', 'ftp'));--> statement-breakpoint
ALTER TABLE "feed" ADD CONSTRAINT "feed_secret_needs_source" CHECK ("feed"."source_secret" is null or "feed"."source"->>'kind' <> 'upload');--> statement-breakpoint
ALTER TABLE "feed" ADD CONSTRAINT "feed_check_every_range" CHECK ("feed"."check_every_min" between 1 and 1440);--> statement-breakpoint
ALTER TABLE "feed" ADD CONSTRAINT "feed_max_age_matches" CHECK (("feed"."fresh_rule" = 'max_age') = ("feed"."max_age_min" is not null));--> statement-breakpoint
ALTER TABLE "feed" ADD CONSTRAINT "feed_max_age_range" CHECK ("feed"."max_age_min" between 1 and 10080);--> statement-breakpoint
ALTER TABLE "feed" ADD CONSTRAINT "feed_lead_range" CHECK ("feed"."lead_min" between 0 and 1440);--> statement-breakpoint
ALTER TABLE "feed" ADD CONSTRAINT "feed_fallback_matches" CHECK (("feed"."fallback" = 'item') = ("feed"."fallback_item_id" is not null));--> statement-breakpoint
ALTER TABLE "feed" ADD CONSTRAINT "feed_failures_not_negative" CHECK ("feed"."failures_in_row" >= 0);--> statement-breakpoint
ALTER TABLE "feed" ADD CONSTRAINT "feed_source_state_is_object" CHECK ("feed"."source_state" is null or jsonb_typeof("feed"."source_state") = 'object');--> statement-breakpoint
CREATE POLICY "tenant" ON "feed_edition" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "feed_edition" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);