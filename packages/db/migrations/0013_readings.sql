CREATE TABLE "reading_now" (
	"org_id" text NOT NULL,
	"box_id" text NOT NULL,
	"source" text NOT NULL,
	"metric" text NOT NULL,
	"value" double precision NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	CONSTRAINT "reading_now_pkey" PRIMARY KEY("org_id","box_id","source","metric"),
	CONSTRAINT "reading_now_source_filled" CHECK ("reading_now"."source" <> ''),
	CONSTRAINT "reading_now_metric_filled" CHECK ("reading_now"."metric" <> '')
);
--> statement-breakpoint
ALTER TABLE "reading_now" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "box" ADD COLUMN "clock_offset_ms" bigint;--> statement-breakpoint
ALTER TABLE "box" ADD COLUMN "clock_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reading_now" ADD CONSTRAINT "reading_now_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_now" ADD CONSTRAINT "reading_now_box_fk" FOREIGN KEY ("org_id","box_id") REFERENCES "public"."box"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "box_entry_received_idx" ON "box_entry" USING btree ("received_at");--> statement-breakpoint
ALTER TABLE "box" ADD CONSTRAINT "box_clock_with_time" CHECK (("box"."clock_offset_ms" is null) = ("box"."clock_checked_at" is null));--> statement-breakpoint
CREATE POLICY "tenant" ON "reading_now" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "reading_now" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);