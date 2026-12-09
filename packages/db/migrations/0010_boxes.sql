CREATE TYPE "public"."box_role" AS ENUM('on_air', 'standby');--> statement-breakpoint
CREATE TABLE "box" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"station_id" text NOT NULL,
	"name" text NOT NULL,
	"role" "box_role" NOT NULL,
	"public_key" text,
	"enrol_code_hash" text,
	"enrol_code_expires_at" timestamp with time zone,
	"enrolled_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone,
	"agent_version" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "box_org_id_key" UNIQUE("org_id","id"),
	CONSTRAINT "box_name_filled" CHECK (btrim("box"."name") <> ''),
	CONSTRAINT "box_code_with_expiry" CHECK (("box"."enrol_code_hash" is null) = ("box"."enrol_code_expires_at" is null)),
	CONSTRAINT "box_enrolled_with_key" CHECK (("box"."enrolled_at" is null) = ("box"."public_key" is null))
);
--> statement-breakpoint
ALTER TABLE "box" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "box_entry" (
	"org_id" text NOT NULL,
	"box_id" text NOT NULL,
	"outbox_id" text NOT NULL,
	"seq" bigint NOT NULL,
	"kind" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"body" jsonb NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	CONSTRAINT "box_entry_pkey" PRIMARY KEY("org_id","box_id","outbox_id","seq"),
	CONSTRAINT "box_entry_seq_positive" CHECK ("box_entry"."seq" >= 1),
	CONSTRAINT "box_entry_outbox_filled" CHECK ("box_entry"."outbox_id" <> ''),
	CONSTRAINT "box_entry_kind_filled" CHECK ("box_entry"."kind" <> ''),
	CONSTRAINT "box_entry_body_is_object" CHECK (jsonb_typeof("box_entry"."body") = 'object')
);
--> statement-breakpoint
ALTER TABLE "box_entry" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "box" ADD CONSTRAINT "box_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "box" ADD CONSTRAINT "box_station_fk" FOREIGN KEY ("org_id","station_id") REFERENCES "public"."station"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "box_entry" ADD CONSTRAINT "box_entry_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "box_entry" ADD CONSTRAINT "box_entry_box_fk" FOREIGN KEY ("org_id","box_id") REFERENCES "public"."box"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "box_enrol_code_key" ON "box" USING btree ("enrol_code_hash") WHERE "box"."enrol_code_hash" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "box_one_on_air_key" ON "box" USING btree ("org_id","station_id") WHERE "box"."role" = 'on_air' and "box"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "box_station_idx" ON "box" USING btree ("org_id","station_id");--> statement-breakpoint
CREATE INDEX "box_entry_kind_at_idx" ON "box_entry" USING btree ("org_id","box_id","kind","at");--> statement-breakpoint
CREATE POLICY "tenant" ON "box" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "box" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant" ON "box_entry" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "box_entry" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);