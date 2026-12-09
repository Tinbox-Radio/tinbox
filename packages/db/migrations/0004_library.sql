CREATE TYPE "public"."cue_source" AS ENUM('import', 'analysis', 'manual');--> statement-breakpoint
CREATE TYPE "public"."item_kind" AS ENUM('song', 'jingle', 'spot', 'promo', 'other');--> statement-breakpoint
CREATE TABLE "artist" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artist_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "artist_org_name_key" UNIQUE("org_id","name_key"),
	CONSTRAINT "artist_name_key_filled" CHECK ("artist"."name_key" <> '')
);
--> statement-breakpoint
ALTER TABLE "artist" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "attribute" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attribute_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "attribute_org_name_key" UNIQUE("org_id","name_key"),
	CONSTRAINT "attribute_name_key_filled" CHECK ("attribute"."name_key" <> '')
);
--> statement-breakpoint
ALTER TABLE "attribute" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "attribute_value" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"attribute_id" text NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attribute_value_org_attribute_id_key" UNIQUE("org_id","attribute_id","id"),
	CONSTRAINT "attribute_value_name_key" UNIQUE("org_id","attribute_id","name_key"),
	CONSTRAINT "attribute_value_name_key_filled" CHECK ("attribute_value"."name_key" <> '')
);
--> statement-breakpoint
ALTER TABLE "attribute_value" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "category" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"parent_id" text,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "category_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "category_sibling_name_key" UNIQUE NULLS NOT DISTINCT("org_id","parent_id","name_key"),
	CONSTRAINT "category_name_key_filled" CHECK ("category"."name_key" <> ''),
	CONSTRAINT "category_not_own_parent" CHECK ("category"."parent_id" is distinct from "category"."id")
);
--> statement-breakpoint
ALTER TABLE "category" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "day_part" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"hours" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "day_part_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "day_part_org_name_key" UNIQUE("org_id","name_key"),
	CONSTRAINT "day_part_name_key_filled" CHECK ("day_part"."name_key" <> ''),
	CONSTRAINT "day_part_hours_format" CHECK ("day_part"."hours" ~ '^[01]{168}$')
);
--> statement-breakpoint
ALTER TABLE "day_part" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "import_link" (
	"org_id" text NOT NULL,
	"source" text NOT NULL,
	"kind" text NOT NULL,
	"ref" text NOT NULL,
	"entity_id" text NOT NULL,
	"data" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_link_org_id_source_kind_ref_pk" PRIMARY KEY("org_id","source","kind","ref")
);
--> statement-breakpoint
ALTER TABLE "import_link" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "item" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"kind" "item_kind" NOT NULL,
	"title" text NOT NULL,
	"title_key" text NOT NULL,
	"code" text,
	"album" text,
	"year" integer,
	"media_file_id" text,
	"source_path" text,
	"day_part_id" text,
	"cue_in_ms" integer,
	"intro_ms" integer,
	"outro_ms" integer,
	"segue_ms" integer,
	"cue_out_ms" integer,
	"cue_source" "cue_source",
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "item_title_filled" CHECK ("item"."title" <> '' and "item"."title_key" <> ''),
	CONSTRAINT "item_year_range" CHECK ("item"."year" between 1000 and 2999),
	CONSTRAINT "item_cues_not_negative" CHECK (coalesce("item"."cue_in_ms", 0) >= 0 and coalesce("item"."intro_ms", 0) >= 0 and coalesce("item"."outro_ms", 0) >= 0
        and coalesce("item"."segue_ms", 0) >= 0 and coalesce("item"."cue_out_ms", 0) >= 0),
	CONSTRAINT "item_cue_in_before_out" CHECK ("item"."cue_in_ms" < "item"."cue_out_ms")
);
--> statement-breakpoint
ALTER TABLE "item" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "item_artist" (
	"org_id" text NOT NULL,
	"item_id" text NOT NULL,
	"artist_id" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "item_artist_item_id_artist_id_pk" PRIMARY KEY("item_id","artist_id")
);
--> statement-breakpoint
ALTER TABLE "item_artist" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "item_attribute" (
	"org_id" text NOT NULL,
	"item_id" text NOT NULL,
	"attribute_id" text NOT NULL,
	"value_id" text NOT NULL,
	CONSTRAINT "item_attribute_item_id_attribute_id_pk" PRIMARY KEY("item_id","attribute_id")
);
--> statement-breakpoint
ALTER TABLE "item_attribute" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "item_category" (
	"org_id" text NOT NULL,
	"item_id" text NOT NULL,
	"category_id" text NOT NULL,
	CONSTRAINT "item_category_item_id_category_id_pk" PRIMARY KEY("item_id","category_id")
);
--> statement-breakpoint
ALTER TABLE "item_category" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "media_file" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"sha256" text NOT NULL,
	"bytes" bigint NOT NULL,
	"original_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_file_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "media_file_org_sha256_key" UNIQUE("org_id","sha256"),
	CONSTRAINT "media_file_sha256_format" CHECK ("media_file"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "media_file_bytes_positive" CHECK ("media_file"."bytes" > 0)
);
--> statement-breakpoint
ALTER TABLE "media_file" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "artist" ADD CONSTRAINT "artist_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attribute" ADD CONSTRAINT "attribute_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attribute_value" ADD CONSTRAINT "attribute_value_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attribute_value" ADD CONSTRAINT "attribute_value_attribute_fk" FOREIGN KEY ("org_id","attribute_id") REFERENCES "public"."attribute"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category" ADD CONSTRAINT "category_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category" ADD CONSTRAINT "category_parent_fk" FOREIGN KEY ("org_id","parent_id") REFERENCES "public"."category"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "day_part" ADD CONSTRAINT "day_part_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_link" ADD CONSTRAINT "import_link_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item" ADD CONSTRAINT "item_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item" ADD CONSTRAINT "item_media_file_fk" FOREIGN KEY ("org_id","media_file_id") REFERENCES "public"."media_file"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item" ADD CONSTRAINT "item_day_part_fk" FOREIGN KEY ("org_id","day_part_id") REFERENCES "public"."day_part"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_artist" ADD CONSTRAINT "item_artist_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_artist" ADD CONSTRAINT "item_artist_item_fk" FOREIGN KEY ("org_id","item_id") REFERENCES "public"."item"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_artist" ADD CONSTRAINT "item_artist_artist_fk" FOREIGN KEY ("org_id","artist_id") REFERENCES "public"."artist"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_attribute" ADD CONSTRAINT "item_attribute_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_attribute" ADD CONSTRAINT "item_attribute_item_fk" FOREIGN KEY ("org_id","item_id") REFERENCES "public"."item"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_attribute" ADD CONSTRAINT "item_attribute_value_fk" FOREIGN KEY ("org_id","attribute_id","value_id") REFERENCES "public"."attribute_value"("org_id","attribute_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_category" ADD CONSTRAINT "item_category_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_category" ADD CONSTRAINT "item_category_item_fk" FOREIGN KEY ("org_id","item_id") REFERENCES "public"."item"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_category" ADD CONSTRAINT "item_category_category_fk" FOREIGN KEY ("org_id","category_id") REFERENCES "public"."category"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_file" ADD CONSTRAINT "media_file_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "import_link_entity_idx" ON "import_link" USING btree ("org_id","entity_id");--> statement-breakpoint
CREATE INDEX "item_org_kind_idx" ON "item" USING btree ("org_id","kind");--> statement-breakpoint
CREATE INDEX "item_org_code_idx" ON "item" USING btree ("org_id","code");--> statement-breakpoint
CREATE INDEX "item_org_media_file_idx" ON "item" USING btree ("org_id","media_file_id");--> statement-breakpoint
CREATE INDEX "item_artist_artist_idx" ON "item_artist" USING btree ("org_id","artist_id");--> statement-breakpoint
CREATE INDEX "item_attribute_value_idx" ON "item_attribute" USING btree ("org_id","value_id");--> statement-breakpoint
CREATE INDEX "item_category_category_idx" ON "item_category" USING btree ("org_id","category_id");--> statement-breakpoint
CREATE POLICY "tenant" ON "artist" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "artist" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "attribute" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "attribute" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "attribute_value" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "attribute_value" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "category" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "category" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "day_part" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "day_part" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "import_link" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "import_link" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "item" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "item" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "item_artist" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "item_artist" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "item_attribute" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "item_attribute" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "item_category" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "item_category" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "media_file" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "media_file" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);