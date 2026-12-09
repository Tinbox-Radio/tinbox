CREATE TYPE "public"."ad_source_format" AS ENUM('onair_spots');--> statement-breakpoint
CREATE TYPE "public"."placement_origin" AS ENUM('planner', 'manual', 'source');--> statement-breakpoint
CREATE TYPE "public"."rule_position" AS ENUM('any', 'first', 'second', 'last');--> statement-breakpoint
CREATE TYPE "public"."rule_spread" AS ENUM('even', 'random', 'every_hour');--> statement-breakpoint
CREATE TYPE "public"."rule_weeks" AS ENUM('all', 'even', 'odd', 'cycle');--> statement-breakpoint
CREATE TABLE "ad_source" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"format" "ad_source_format" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ad_source_station_id_key" UNIQUE("org_id","station_id","id"),
	CONSTRAINT "ad_source_station_name_key" UNIQUE("org_id","station_id","name_key"),
	CONSTRAINT "ad_source_name_key_filled" CHECK ("ad_source"."name_key" <> '')
);
--> statement-breakpoint
ALTER TABLE "ad_source" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ad_placement" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"hour_starts_at" timestamp with time zone NOT NULL,
	"day" date NOT NULL,
	"break_type_id" text NOT NULL,
	"ordinal" smallint NOT NULL,
	"position" smallint NOT NULL,
	"item_id" text NOT NULL,
	"origin" "placement_origin" NOT NULL,
	"campaign_id" text,
	"rule_id" text,
	"source_id" text,
	"locked" boolean DEFAULT false NOT NULL,
	"stands_for" timestamp with time zone,
	"dropped" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ad_placement_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "ad_placement_on_the_hour" CHECK (extract(epoch from "ad_placement"."hour_starts_at")::bigint % 900 = 0),
	CONSTRAINT "ad_placement_places_not_negative" CHECK ("ad_placement"."ordinal" >= 0 and "ad_placement"."position" >= 0),
	CONSTRAINT "ad_placement_source_whole" CHECK (("ad_placement"."source_id" is not null) = ("ad_placement"."origin" = 'source')),
	CONSTRAINT "ad_placement_planner_has_campaign" CHECK ("ad_placement"."origin" <> 'planner' or "ad_placement"."campaign_id" is not null),
	CONSTRAINT "ad_placement_dropped_known" CHECK ("ad_placement"."dropped" <@ '{position,spread,voice_separation,sector_separation,advertiser_separation}'::text[])
);
--> statement-breakpoint
ALTER TABLE "ad_placement" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ad_source_break" (
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"source_id" text NOT NULL,
	"key" text NOT NULL,
	"break_type_id" text NOT NULL,
	"ordinal" smallint DEFAULT 0 NOT NULL,
	CONSTRAINT "ad_source_break_source_id_key_pk" PRIMARY KEY("source_id","key"),
	CONSTRAINT "ad_source_break_target_key" UNIQUE("source_id","break_type_id","ordinal"),
	CONSTRAINT "ad_source_break_key_filled" CHECK ("ad_source_break"."key" <> ''),
	CONSTRAINT "ad_source_break_ordinal_range" CHECK ("ad_source_break"."ordinal" between 0 and 59)
);
--> statement-breakpoint
ALTER TABLE "ad_source_break" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ad_source_day" (
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"source_id" text NOT NULL,
	"day" date NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"sha256" text NOT NULL,
	"file_name" text,
	"breaks" integer NOT NULL,
	"spots" integer NOT NULL,
	"problems" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "ad_source_day_source_id_day_pk" PRIMARY KEY("source_id","day"),
	CONSTRAINT "ad_source_day_sha256_format" CHECK ("ad_source_day"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "ad_source_day_counts_not_negative" CHECK ("ad_source_day"."breaks" >= 0 and "ad_source_day"."spots" >= 0),
	CONSTRAINT "ad_source_day_problems_is_array" CHECK (jsonb_typeof("ad_source_day"."problems") = 'array')
);
--> statement-breakpoint
ALTER TABLE "ad_source_day" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "advertiser" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"sector_id" text,
	"reference" text,
	"contact_name" text,
	"email" text,
	"phone" text,
	"address" text,
	"vat_number" text,
	"account_manager" text,
	"notes" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "advertiser_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "advertiser_org_name_key" UNIQUE("org_id","name_key"),
	CONSTRAINT "advertiser_name_key_filled" CHECK ("advertiser"."name_key" <> '')
);
--> statement-breakpoint
ALTER TABLE "advertiser" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "campaign" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"advertiser_id" text NOT NULL,
	"name" text NOT NULL,
	"reference" text,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"cancelled_at" timestamp with time zone,
	"separate_advertiser" boolean DEFAULT true NOT NULL,
	"separate_sector" boolean DEFAULT true NOT NULL,
	"separate_voice" boolean DEFAULT false NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaign_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "campaign_name_filled" CHECK ("campaign"."name" <> ''),
	CONSTRAINT "campaign_ends_after_start" CHECK ("campaign"."ends_on" >= "campaign"."starts_on")
);
--> statement-breakpoint
ALTER TABLE "campaign" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "campaign_rule" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"campaign_id" text NOT NULL,
	"station_id" text NOT NULL,
	"plays_per_day" smallint[] NOT NULL,
	"hours" text NOT NULL,
	"position" "rule_position" DEFAULT 'any' NOT NULL,
	"spread" "rule_spread" DEFAULT 'even' NOT NULL,
	"weeks" "rule_weeks" DEFAULT 'all' NOT NULL,
	"cycle_length" smallint,
	"cycle_week" smallint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaign_rule_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "campaign_rule_station_id_key" UNIQUE("org_id","station_id","id"),
	CONSTRAINT "campaign_rule_plays_per_weekday" CHECK (array_length("campaign_rule"."plays_per_day", 1) = 7 and 0 <= all ("campaign_rule"."plays_per_day") and 500 >= all ("campaign_rule"."plays_per_day")),
	CONSTRAINT "campaign_rule_hours_format" CHECK ("campaign_rule"."hours" ~ '^[01]{168}$'),
	CONSTRAINT "campaign_rule_cycle_whole" CHECK (("campaign_rule"."weeks" = 'cycle') = ("campaign_rule"."cycle_length" is not null) and ("campaign_rule"."weeks" = 'cycle') = ("campaign_rule"."cycle_week" is not null)),
	CONSTRAINT "campaign_rule_cycle_range" CHECK ("campaign_rule"."cycle_length" between 2 and 52 and "campaign_rule"."cycle_week" between 1 and "campaign_rule"."cycle_length")
);
--> statement-breakpoint
ALTER TABLE "campaign_rule" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "campaign_rule_break_type" (
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"rule_id" text NOT NULL,
	"break_type_id" text NOT NULL,
	CONSTRAINT "campaign_rule_break_type_rule_id_break_type_id_pk" PRIMARY KEY("rule_id","break_type_id")
);
--> statement-breakpoint
ALTER TABLE "campaign_rule_break_type" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "campaign_spot" (
	"org_id" text NOT NULL,
	"campaign_id" text NOT NULL,
	"item_id" text NOT NULL,
	"share" smallint DEFAULT 1 NOT NULL,
	"starts_on" date,
	"ends_on" date,
	CONSTRAINT "campaign_spot_campaign_id_item_id_pk" PRIMARY KEY("campaign_id","item_id"),
	CONSTRAINT "campaign_spot_share_range" CHECK ("campaign_spot"."share" between 1 and 100),
	CONSTRAINT "campaign_spot_ends_after_start" CHECK ("campaign_spot"."ends_on" >= "campaign_spot"."starts_on")
);
--> statement-breakpoint
ALTER TABLE "campaign_spot" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sector" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sector_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "sector_org_name_key" UNIQUE("org_id","name_key"),
	CONSTRAINT "sector_name_key_filled" CHECK ("sector"."name_key" <> '')
);
--> statement-breakpoint
ALTER TABLE "sector" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "spot" (
	"org_id" text NOT NULL,
	"item_id" text PRIMARY KEY NOT NULL,
	"advertiser_id" text NOT NULL,
	"voice" text,
	"voice_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "spot_org_item_key" UNIQUE("org_id","item_id"),
	CONSTRAINT "spot_voice_whole" CHECK (("spot"."voice" is null) = ("spot"."voice_key" is null))
);
--> statement-breakpoint
ALTER TABLE "spot" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "break_type" ADD COLUMN "positions" text[] DEFAULT '{first,second,last}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "break_type" ADD COLUMN "ad_source_id" text;--> statement-breakpoint
ALTER TABLE "break_type" ADD CONSTRAINT "break_type_source_id_key" UNIQUE("org_id","station_id","ad_source_id","id");--> statement-breakpoint
ALTER TABLE "ad_source" ADD CONSTRAINT "ad_source_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_source" ADD CONSTRAINT "ad_source_station_fk" FOREIGN KEY ("org_id","station_id") REFERENCES "public"."station"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_placement" ADD CONSTRAINT "ad_placement_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_placement" ADD CONSTRAINT "ad_placement_station_fk" FOREIGN KEY ("org_id","station_id") REFERENCES "public"."station"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_placement" ADD CONSTRAINT "ad_placement_break_type_fk" FOREIGN KEY ("org_id","station_id","break_type_id") REFERENCES "public"."break_type"("org_id","station_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_placement" ADD CONSTRAINT "ad_placement_item_fk" FOREIGN KEY ("org_id","item_id") REFERENCES "public"."item"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_placement" ADD CONSTRAINT "ad_placement_campaign_fk" FOREIGN KEY ("org_id","campaign_id") REFERENCES "public"."campaign"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_placement" ADD CONSTRAINT "ad_placement_source_fk" FOREIGN KEY ("org_id","station_id","source_id") REFERENCES "public"."ad_source"("org_id","station_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_source_break" ADD CONSTRAINT "ad_source_break_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_source_break" ADD CONSTRAINT "ad_source_break_source_fk" FOREIGN KEY ("org_id","station_id","source_id") REFERENCES "public"."ad_source"("org_id","station_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_source_break" ADD CONSTRAINT "ad_source_break_type_fk" FOREIGN KEY ("org_id","station_id","source_id","break_type_id") REFERENCES "public"."break_type"("org_id","station_id","ad_source_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_source_day" ADD CONSTRAINT "ad_source_day_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_source_day" ADD CONSTRAINT "ad_source_day_source_fk" FOREIGN KEY ("org_id","station_id","source_id") REFERENCES "public"."ad_source"("org_id","station_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advertiser" ADD CONSTRAINT "advertiser_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advertiser" ADD CONSTRAINT "advertiser_sector_fk" FOREIGN KEY ("org_id","sector_id") REFERENCES "public"."sector"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign" ADD CONSTRAINT "campaign_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign" ADD CONSTRAINT "campaign_advertiser_fk" FOREIGN KEY ("org_id","advertiser_id") REFERENCES "public"."advertiser"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_rule" ADD CONSTRAINT "campaign_rule_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_rule" ADD CONSTRAINT "campaign_rule_campaign_fk" FOREIGN KEY ("org_id","campaign_id") REFERENCES "public"."campaign"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_rule" ADD CONSTRAINT "campaign_rule_station_fk" FOREIGN KEY ("org_id","station_id") REFERENCES "public"."station"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_rule_break_type" ADD CONSTRAINT "campaign_rule_break_type_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_rule_break_type" ADD CONSTRAINT "campaign_rule_break_type_rule_fk" FOREIGN KEY ("org_id","station_id","rule_id") REFERENCES "public"."campaign_rule"("org_id","station_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_rule_break_type" ADD CONSTRAINT "campaign_rule_break_type_type_fk" FOREIGN KEY ("org_id","station_id","break_type_id") REFERENCES "public"."break_type"("org_id","station_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_spot" ADD CONSTRAINT "campaign_spot_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_spot" ADD CONSTRAINT "campaign_spot_campaign_fk" FOREIGN KEY ("org_id","campaign_id") REFERENCES "public"."campaign"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_spot" ADD CONSTRAINT "campaign_spot_spot_fk" FOREIGN KEY ("org_id","item_id") REFERENCES "public"."spot"("org_id","item_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sector" ADD CONSTRAINT "sector_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spot" ADD CONSTRAINT "spot_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spot" ADD CONSTRAINT "spot_item_fk" FOREIGN KEY ("org_id","item_id") REFERENCES "public"."item"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spot" ADD CONSTRAINT "spot_advertiser_fk" FOREIGN KEY ("org_id","advertiser_id") REFERENCES "public"."advertiser"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ad_placement_station_hour_idx" ON "ad_placement" USING btree ("org_id","station_id","hour_starts_at");--> statement-breakpoint
CREATE INDEX "ad_placement_station_day_idx" ON "ad_placement" USING btree ("org_id","station_id","day");--> statement-breakpoint
CREATE INDEX "ad_placement_campaign_idx" ON "ad_placement" USING btree ("org_id","campaign_id");--> statement-breakpoint
CREATE INDEX "ad_placement_item_idx" ON "ad_placement" USING btree ("org_id","item_id","hour_starts_at");--> statement-breakpoint
CREATE INDEX "ad_source_day_station_idx" ON "ad_source_day" USING btree ("org_id","station_id","day");--> statement-breakpoint
CREATE INDEX "campaign_advertiser_idx" ON "campaign" USING btree ("org_id","advertiser_id");--> statement-breakpoint
CREATE INDEX "campaign_dates_idx" ON "campaign" USING btree ("org_id","ends_on","starts_on");--> statement-breakpoint
CREATE INDEX "campaign_rule_campaign_idx" ON "campaign_rule" USING btree ("org_id","campaign_id");--> statement-breakpoint
CREATE INDEX "campaign_rule_station_idx" ON "campaign_rule" USING btree ("org_id","station_id");--> statement-breakpoint
CREATE INDEX "campaign_rule_break_type_type_idx" ON "campaign_rule_break_type" USING btree ("org_id","break_type_id");--> statement-breakpoint
CREATE INDEX "campaign_spot_item_idx" ON "campaign_spot" USING btree ("org_id","item_id");--> statement-breakpoint
CREATE INDEX "spot_advertiser_idx" ON "spot" USING btree ("org_id","advertiser_id");--> statement-breakpoint
ALTER TABLE "break_type" ADD CONSTRAINT "break_type_ad_source_fk" FOREIGN KEY ("org_id","station_id","ad_source_id") REFERENCES "public"."ad_source"("org_id","station_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "break_type" ADD CONSTRAINT "break_type_positions_known" CHECK ("break_type"."positions" <@ '{first,second,last}'::text[]);--> statement-breakpoint
CREATE POLICY "tenant" ON "ad_source" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "ad_source" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "ad_placement" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "ad_placement" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "ad_source_break" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "ad_source_break" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "ad_source_day" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "ad_source_day" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "advertiser" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "advertiser" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "campaign" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "campaign" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "campaign_rule" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "campaign_rule" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "campaign_rule_break_type" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "campaign_rule_break_type" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "campaign_spot" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "campaign_spot" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "sector" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "sector" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "spot" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "spot" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);