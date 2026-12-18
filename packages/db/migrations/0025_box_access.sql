CREATE TABLE "gate" (
	"id" text PRIMARY KEY NOT NULL,
	"public_key" text NOT NULL,
	"seen_at" timestamp with time zone NOT NULL,
	CONSTRAINT "gate_one" CHECK ("gate"."id" = 'gate'),
	CONSTRAINT "gate_public_key_form" CHECK ("gate"."public_key" ~ '^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$')
);
--> statement-breakpoint
ALTER TABLE "gate" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "box" ADD COLUMN "tunnel_key" text;--> statement-breakpoint
CREATE UNIQUE INDEX "box_tunnel_key_key" ON "box" USING btree ("tunnel_key") WHERE "box"."tunnel_key" is not null;--> statement-breakpoint
ALTER TABLE "box" ADD CONSTRAINT "box_tunnel_key_form" CHECK ("box"."tunnel_key" ~ '^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$');--> statement-breakpoint
CREATE POLICY "system" ON "gate" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);