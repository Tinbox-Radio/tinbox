CREATE TABLE "live_part" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "live_part_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" text NOT NULL,
	"box_id" text NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"sound" "bytea" NOT NULL,
	CONSTRAINT "live_part_sound_filled" CHECK (octet_length("live_part"."sound") > 0)
);
--> statement-breakpoint
ALTER TABLE "live_part" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "box" ADD COLUMN "listen_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "live_part" ADD CONSTRAINT "live_part_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_part" ADD CONSTRAINT "live_part_box_fk" FOREIGN KEY ("org_id","box_id") REFERENCES "public"."box"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "live_part_box_idx" ON "live_part" USING btree ("org_id","box_id","id");--> statement-breakpoint
CREATE INDEX "live_part_received_idx" ON "live_part" USING btree ("received_at");--> statement-breakpoint
CREATE POLICY "tenant" ON "live_part" AS PERMISSIVE FOR ALL TO "tinbox_app" USING (org_id = current_setting('tinbox.org_id', true)) WITH CHECK (org_id = current_setting('tinbox.org_id', true));--> statement-breakpoint
CREATE POLICY "system" ON "live_part" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);