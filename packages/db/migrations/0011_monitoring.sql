CREATE TYPE "public"."alert_event" AS ENUM('opened', 'worse', 'resolved');--> statement-breakpoint
CREATE TYPE "public"."alert_resolution" AS ENUM('recovered', 'gone');--> statement-breakpoint
CREATE TYPE "public"."alert_severity" AS ENUM('warning', 'error');--> statement-breakpoint
CREATE TYPE "public"."alert_subject" AS ENUM('box', 'feed', 'stream', 'device');--> statement-breakpoint
CREATE TABLE "alert" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"code" text NOT NULL,
	"subject_kind" "alert_subject" NOT NULL,
	"subject_id" text NOT NULL,
	"subject_name" text NOT NULL,
	"severity" "alert_severity" NOT NULL,
	"detail" jsonb NOT NULL,
	"since" timestamp with time zone,
	"opened_at" timestamp with time zone NOT NULL,
	"recovering_since" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"resolution" "alert_resolution",
	"acknowledged_at" timestamp with time zone,
	"acknowledged_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alert_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "alert_code_filled" CHECK ("alert"."code" <> ''),
	CONSTRAINT "alert_subject_filled" CHECK ("alert"."subject_id" <> ''),
	CONSTRAINT "alert_detail_is_object" CHECK (jsonb_typeof("alert"."detail") = 'object'),
	CONSTRAINT "alert_resolved_with_reason" CHECK (("alert"."resolved_at" is null) = ("alert"."resolution" is null)),
	CONSTRAINT "alert_acknowledged_by_someone" CHECK (("alert"."acknowledged_at" is null) = ("alert"."acknowledged_by" is null)),
	CONSTRAINT "alert_recovering_while_open" CHECK ("alert"."recovering_since" is null or "alert"."resolved_at" is null)
);
--> statement-breakpoint
ALTER TABLE "alert" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "alert_notice" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"alert_id" text NOT NULL,
	"event" "alert_event" NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_try_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	CONSTRAINT "alert_notice_attempts_counted" CHECK ("alert_notice"."attempts" >= 0),
	CONSTRAINT "alert_notice_sent_or_failed" CHECK ("alert_notice"."sent_at" is null or "alert_notice"."failed_at" is null)
);
--> statement-breakpoint
ALTER TABLE "alert_notice" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "alert_recipient" (
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"user_id" text NOT NULL,
	"min_severity" "alert_severity" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alert_recipient_pkey" PRIMARY KEY("org_id","station_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "alert_recipient" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "station_watch" (
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"watched_at" timestamp with time zone NOT NULL,
	"feeds_watched_at" timestamp with time zone,
	CONSTRAINT "station_watch_pkey" PRIMARY KEY("org_id","station_id")
);
--> statement-breakpoint
ALTER TABLE "station_watch" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "alert" ADD CONSTRAINT "alert_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert" ADD CONSTRAINT "alert_station_fk" FOREIGN KEY ("org_id","station_id") REFERENCES "public"."station"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_notice" ADD CONSTRAINT "alert_notice_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_notice" ADD CONSTRAINT "alert_notice_alert_fk" FOREIGN KEY ("org_id","alert_id") REFERENCES "public"."alert"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_recipient" ADD CONSTRAINT "alert_recipient_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_recipient" ADD CONSTRAINT "alert_recipient_station_fk" FOREIGN KEY ("org_id","station_id") REFERENCES "public"."station"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_recipient" ADD CONSTRAINT "alert_recipient_member_fk" FOREIGN KEY ("org_id","user_id") REFERENCES "public"."member"("org_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "station_watch" ADD CONSTRAINT "station_watch_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "station_watch" ADD CONSTRAINT "station_watch_station_fk" FOREIGN KEY ("org_id","station_id") REFERENCES "public"."station"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "alert_one_open_key" ON "alert" USING btree ("org_id","station_id","code","subject_id") WHERE "alert"."resolved_at" is null;--> statement-breakpoint
CREATE INDEX "alert_station_idx" ON "alert" USING btree ("org_id","station_id","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "alert_resolved_idx" ON "alert" USING btree ("resolved_at") WHERE "alert"."resolved_at" is not null;--> statement-breakpoint
CREATE INDEX "alert_notice_alert_idx" ON "alert_notice" USING btree ("org_id","alert_id");--> statement-breakpoint
CREATE INDEX "alert_notice_due_idx" ON "alert_notice" USING btree ("next_try_at") WHERE "alert_notice"."sent_at" is null and "alert_notice"."failed_at" is null;--> statement-breakpoint
CREATE POLICY "tenant" ON "alert" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "alert" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "alert_notice" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "alert_notice" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "alert_recipient" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "alert_recipient" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "station_watch" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "station_watch" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);