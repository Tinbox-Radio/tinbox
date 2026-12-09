CREATE TYPE "public"."element_kind" AS ENUM('category', 'item', 'bulletin', 'break');--> statement-breakpoint
CREATE TYPE "public"."feed_kind" AS ENUM('news', 'weather', 'other');--> statement-breakpoint
CREATE TYPE "public"."start_kind" AS ENUM('follow', 'fixed', 'soft');--> statement-breakpoint
CREATE TYPE "public"."entry_kind" AS ENUM('item', 'bulletin', 'break');--> statement-breakpoint
CREATE TYPE "public"."entry_origin" AS ENUM('category', 'fixed', 'manual');--> statement-breakpoint
CREATE TYPE "public"."hour_end" AS ENUM('cut', 'overrun');--> statement-breakpoint
CREATE TABLE "break_type" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"expected_ms" integer NOT NULL,
	"max_spots" integer,
	"max_ms" integer,
	"open_item_id" text,
	"close_item_id" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "break_type_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "break_type_station_id_key" UNIQUE("org_id","station_id","id"),
	CONSTRAINT "break_type_station_name_key" UNIQUE("org_id","station_id","name_key"),
	CONSTRAINT "break_type_name_key_filled" CHECK ("break_type"."name_key" <> ''),
	CONSTRAINT "break_type_expected_range" CHECK ("break_type"."expected_ms" between 0 and 3600000),
	CONSTRAINT "break_type_limits_positive" CHECK ("break_type"."max_spots" > 0 and "break_type"."max_ms" > 0)
);
--> statement-breakpoint
ALTER TABLE "break_type" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "clock" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clock_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "clock_station_id_key" UNIQUE("org_id","station_id","id"),
	CONSTRAINT "clock_station_name_key" UNIQUE("org_id","station_id","name_key"),
	CONSTRAINT "clock_name_key_filled" CHECK ("clock"."name_key" <> '')
);
--> statement-breakpoint
ALTER TABLE "clock" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "clock_element" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"clock_id" text NOT NULL,
	"position" integer NOT NULL,
	"kind" "element_kind" NOT NULL,
	"item_id" text,
	"feed_id" text,
	"break_type_id" text,
	"start_kind" "start_kind" DEFAULT 'follow' NOT NULL,
	"start_offset_ms" integer,
	CONSTRAINT "clock_element_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "clock_element_position_key" UNIQUE("clock_id","position"),
	CONSTRAINT "clock_element_position_not_negative" CHECK ("clock_element"."position" >= 0),
	CONSTRAINT "clock_element_kind_matches" CHECK (("clock_element"."item_id" is not null) = ("clock_element"."kind" = 'item')
        and ("clock_element"."feed_id" is not null) = ("clock_element"."kind" = 'bulletin')
        and ("clock_element"."break_type_id" is not null) = ("clock_element"."kind" = 'break')),
	CONSTRAINT "clock_element_start_whole" CHECK (("clock_element"."start_offset_ms" is null) = ("clock_element"."start_kind" = 'follow')),
	CONSTRAINT "clock_element_start_in_hour" CHECK ("clock_element"."start_offset_ms" between 0 and 3599999)
);
--> statement-breakpoint
ALTER TABLE "clock_element" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "clock_element_category" (
	"org_id" text NOT NULL,
	"element_id" text NOT NULL,
	"category_id" text NOT NULL,
	CONSTRAINT "clock_element_category_element_id_category_id_pk" PRIMARY KEY("element_id","category_id")
);
--> statement-breakpoint
ALTER TABLE "clock_element_category" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "day_template" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "day_template_station_id_key" UNIQUE("org_id","station_id","id"),
	CONSTRAINT "day_template_station_name_key" UNIQUE("org_id","station_id","name_key"),
	CONSTRAINT "day_template_name_key_filled" CHECK ("day_template"."name_key" <> '')
);
--> statement-breakpoint
ALTER TABLE "day_template" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "day_template_hour" (
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"template_id" text NOT NULL,
	"hour" smallint NOT NULL,
	"clock_id" text NOT NULL,
	CONSTRAINT "day_template_hour_template_id_hour_pk" PRIMARY KEY("template_id","hour"),
	CONSTRAINT "day_template_hour_range" CHECK ("day_template_hour"."hour" between 0 and 23)
);
--> statement-breakpoint
ALTER TABLE "day_template_hour" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "feed" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"kind" "feed_kind" NOT NULL,
	"expected_ms" integer NOT NULL,
	"intro_item_id" text,
	"outro_item_id" text,
	"source_path" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feed_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "feed_station_id_key" UNIQUE("org_id","station_id","id"),
	CONSTRAINT "feed_station_name_key" UNIQUE("org_id","station_id","name_key"),
	CONSTRAINT "feed_name_key_filled" CHECK ("feed"."name_key" <> ''),
	CONSTRAINT "feed_expected_range" CHECK ("feed"."expected_ms" between 0 and 3600000)
);
--> statement-breakpoint
ALTER TABLE "feed" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "scheduling_rules" (
	"org_id" text NOT NULL,
	"station_id" text PRIMARY KEY NOT NULL,
	"artist_separation_min" integer NOT NULL,
	"title_separation_min" integer NOT NULL,
	"rotation_spread_pct" smallint NOT NULL,
	"enforce_day_parts" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scheduling_rules_separation_range" CHECK ("scheduling_rules"."artist_separation_min" between 0 and 10080 and "scheduling_rules"."title_separation_min" between 0 and 10080),
	CONSTRAINT "scheduling_rules_spread_range" CHECK ("scheduling_rules"."rotation_spread_pct" between 0 and 50)
);
--> statement-breakpoint
ALTER TABLE "scheduling_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "special_day" (
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"day" date NOT NULL,
	"template_id" text NOT NULL,
	CONSTRAINT "special_day_station_id_day_pk" PRIMARY KEY("station_id","day")
);
--> statement-breakpoint
ALTER TABLE "special_day" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "week_day" (
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"weekday" smallint NOT NULL,
	"template_id" text NOT NULL,
	CONSTRAINT "week_day_station_id_weekday_pk" PRIMARY KEY("station_id","weekday"),
	CONSTRAINT "week_day_range" CHECK ("week_day"."weekday" between 1 and 7)
);
--> statement-breakpoint
ALTER TABLE "week_day" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "play" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"item_id" text,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"source" text NOT NULL,
	"source_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "play_source_ref_key" UNIQUE("org_id","station_id","source","source_ref"),
	CONSTRAINT "play_ends_after_start" CHECK ("play"."ended_at" >= "play"."started_at"),
	CONSTRAINT "play_source_filled" CHECK ("play"."source" <> '')
);
--> statement-breakpoint
ALTER TABLE "play" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "schedule_entry" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"hour_id" text NOT NULL,
	"position" integer NOT NULL,
	"element" integer NOT NULL,
	"kind" "entry_kind" NOT NULL,
	"origin" "entry_origin" NOT NULL,
	"item_id" text,
	"feed_id" text,
	"break_type_id" text,
	"category_ids" text[],
	"start_kind" "start_kind" NOT NULL,
	"start_offset_ms" integer,
	"offset_ms" integer,
	"duration_ms" integer NOT NULL,
	"reserve" boolean NOT NULL,
	"locked" boolean DEFAULT false NOT NULL,
	"why" jsonb,
	CONSTRAINT "schedule_entry_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "schedule_entry_position_key" UNIQUE("hour_id","position"),
	CONSTRAINT "schedule_entry_kind_matches" CHECK (("schedule_entry"."item_id" is not null) = ("schedule_entry"."kind" = 'item')
        and ("schedule_entry"."feed_id" is not null) = ("schedule_entry"."kind" = 'bulletin')
        and ("schedule_entry"."break_type_id" is not null) = ("schedule_entry"."kind" = 'break')),
	CONSTRAINT "schedule_entry_reserve_has_no_time" CHECK ("schedule_entry"."reserve" = ("schedule_entry"."offset_ms" is null)),
	CONSTRAINT "schedule_entry_times_not_negative" CHECK ("schedule_entry"."offset_ms" >= 0 and "schedule_entry"."duration_ms" >= 0 and "schedule_entry"."position" >= 0),
	CONSTRAINT "schedule_entry_start_whole" CHECK (("schedule_entry"."start_offset_ms" is null) = ("schedule_entry"."start_kind" = 'follow')),
	CONSTRAINT "schedule_entry_why_is_object" CHECK ("schedule_entry"."why" is null or jsonb_typeof("schedule_entry"."why") = 'object')
);
--> statement-breakpoint
ALTER TABLE "schedule_entry" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "schedule_hour" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"day" date NOT NULL,
	"hour" smallint NOT NULL,
	"clock_id" text,
	"seed" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"carry_in_ms" integer NOT NULL,
	"carry_out_ms" integer NOT NULL,
	"ends_with" "hour_end" NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"generated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "schedule_hour_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "schedule_hour_station_starts_key" UNIQUE("org_id","station_id","starts_at"),
	CONSTRAINT "schedule_hour_hour_range" CHECK ("schedule_hour"."hour" between 0 and 23),
	CONSTRAINT "schedule_hour_on_the_hour" CHECK (extract(epoch from "schedule_hour"."starts_at")::bigint % 900 = 0),
	CONSTRAINT "schedule_hour_carry_not_negative" CHECK ("schedule_hour"."carry_in_ms" >= 0 and "schedule_hour"."carry_out_ms" >= 0),
	CONSTRAINT "schedule_hour_warnings_is_array" CHECK (jsonb_typeof("schedule_hour"."warnings") = 'array')
);
--> statement-breakpoint
ALTER TABLE "schedule_hour" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "break_type" ADD CONSTRAINT "break_type_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "break_type" ADD CONSTRAINT "break_type_station_fk" FOREIGN KEY ("org_id","station_id") REFERENCES "public"."station"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "break_type" ADD CONSTRAINT "break_type_open_item_fk" FOREIGN KEY ("org_id","open_item_id") REFERENCES "public"."item"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "break_type" ADD CONSTRAINT "break_type_close_item_fk" FOREIGN KEY ("org_id","close_item_id") REFERENCES "public"."item"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clock" ADD CONSTRAINT "clock_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clock" ADD CONSTRAINT "clock_station_fk" FOREIGN KEY ("org_id","station_id") REFERENCES "public"."station"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clock_element" ADD CONSTRAINT "clock_element_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clock_element" ADD CONSTRAINT "clock_element_clock_fk" FOREIGN KEY ("org_id","station_id","clock_id") REFERENCES "public"."clock"("org_id","station_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clock_element" ADD CONSTRAINT "clock_element_item_fk" FOREIGN KEY ("org_id","item_id") REFERENCES "public"."item"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clock_element" ADD CONSTRAINT "clock_element_feed_fk" FOREIGN KEY ("org_id","station_id","feed_id") REFERENCES "public"."feed"("org_id","station_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clock_element" ADD CONSTRAINT "clock_element_break_type_fk" FOREIGN KEY ("org_id","station_id","break_type_id") REFERENCES "public"."break_type"("org_id","station_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clock_element_category" ADD CONSTRAINT "clock_element_category_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clock_element_category" ADD CONSTRAINT "clock_element_category_element_fk" FOREIGN KEY ("org_id","element_id") REFERENCES "public"."clock_element"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clock_element_category" ADD CONSTRAINT "clock_element_category_category_fk" FOREIGN KEY ("org_id","category_id") REFERENCES "public"."category"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "day_template" ADD CONSTRAINT "day_template_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "day_template" ADD CONSTRAINT "day_template_station_fk" FOREIGN KEY ("org_id","station_id") REFERENCES "public"."station"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "day_template_hour" ADD CONSTRAINT "day_template_hour_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "day_template_hour" ADD CONSTRAINT "day_template_hour_template_fk" FOREIGN KEY ("org_id","station_id","template_id") REFERENCES "public"."day_template"("org_id","station_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "day_template_hour" ADD CONSTRAINT "day_template_hour_clock_fk" FOREIGN KEY ("org_id","station_id","clock_id") REFERENCES "public"."clock"("org_id","station_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feed" ADD CONSTRAINT "feed_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feed" ADD CONSTRAINT "feed_station_fk" FOREIGN KEY ("org_id","station_id") REFERENCES "public"."station"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feed" ADD CONSTRAINT "feed_intro_item_fk" FOREIGN KEY ("org_id","intro_item_id") REFERENCES "public"."item"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feed" ADD CONSTRAINT "feed_outro_item_fk" FOREIGN KEY ("org_id","outro_item_id") REFERENCES "public"."item"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling_rules" ADD CONSTRAINT "scheduling_rules_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling_rules" ADD CONSTRAINT "scheduling_rules_station_fk" FOREIGN KEY ("org_id","station_id") REFERENCES "public"."station"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "special_day" ADD CONSTRAINT "special_day_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "special_day" ADD CONSTRAINT "special_day_template_fk" FOREIGN KEY ("org_id","station_id","template_id") REFERENCES "public"."day_template"("org_id","station_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "week_day" ADD CONSTRAINT "week_day_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "week_day" ADD CONSTRAINT "week_day_template_fk" FOREIGN KEY ("org_id","station_id","template_id") REFERENCES "public"."day_template"("org_id","station_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play" ADD CONSTRAINT "play_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play" ADD CONSTRAINT "play_station_fk" FOREIGN KEY ("org_id","station_id") REFERENCES "public"."station"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play" ADD CONSTRAINT "play_item_fk" FOREIGN KEY ("org_id","item_id") REFERENCES "public"."item"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_entry" ADD CONSTRAINT "schedule_entry_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_entry" ADD CONSTRAINT "schedule_entry_hour_fk" FOREIGN KEY ("org_id","hour_id") REFERENCES "public"."schedule_hour"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_entry" ADD CONSTRAINT "schedule_entry_item_fk" FOREIGN KEY ("org_id","item_id") REFERENCES "public"."item"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_entry" ADD CONSTRAINT "schedule_entry_feed_fk" FOREIGN KEY ("org_id","feed_id") REFERENCES "public"."feed"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_entry" ADD CONSTRAINT "schedule_entry_break_type_fk" FOREIGN KEY ("org_id","break_type_id") REFERENCES "public"."break_type"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_hour" ADD CONSTRAINT "schedule_hour_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_hour" ADD CONSTRAINT "schedule_hour_station_fk" FOREIGN KEY ("org_id","station_id") REFERENCES "public"."station"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_hour" ADD CONSTRAINT "schedule_hour_clock_fk" FOREIGN KEY ("org_id","station_id","clock_id") REFERENCES "public"."clock"("org_id","station_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "clock_element_category_category_idx" ON "clock_element_category" USING btree ("org_id","category_id");--> statement-breakpoint
CREATE INDEX "day_template_hour_clock_idx" ON "day_template_hour" USING btree ("org_id","clock_id");--> statement-breakpoint
CREATE INDEX "play_station_item_idx" ON "play" USING btree ("org_id","station_id","item_id","started_at");--> statement-breakpoint
CREATE INDEX "play_station_started_idx" ON "play" USING btree ("org_id","station_id","started_at");--> statement-breakpoint
CREATE INDEX "schedule_entry_item_idx" ON "schedule_entry" USING btree ("org_id","item_id");--> statement-breakpoint
CREATE INDEX "schedule_hour_station_day_idx" ON "schedule_hour" USING btree ("org_id","station_id","day");--> statement-breakpoint
CREATE POLICY "tenant" ON "break_type" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "break_type" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "clock" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "clock" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "clock_element" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "clock_element" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "clock_element_category" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "clock_element_category" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "day_template" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "day_template" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "day_template_hour" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "day_template_hour" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "feed" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "feed" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "scheduling_rules" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "scheduling_rules" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "special_day" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "special_day" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "week_day" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "week_day" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "play" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "play" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "schedule_entry" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "schedule_entry" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "schedule_hour" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "schedule_hour" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);