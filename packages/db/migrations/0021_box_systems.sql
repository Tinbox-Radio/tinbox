CREATE TABLE "system_release" (
	"version" text PRIMARY KEY NOT NULL,
	"compatible" text NOT NULL,
	"sha256" text NOT NULL,
	"bytes" bigint NOT NULL,
	"released_at" timestamp with time zone NOT NULL,
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "system_release_sha256" CHECK ("system_release"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "system_release_bytes" CHECK ("system_release"."bytes" > 0),
	CONSTRAINT "system_release_version" CHECK ("system_release"."version" ~ '^[0-9a-z][0-9a-z.~_-]{0,63}$')
);
--> statement-breakpoint
ALTER TABLE "system_release" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "box" ADD COLUMN "update_asked_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "system_release_newest_idx" ON "system_release" USING btree ("compatible","released_at");--> statement-breakpoint
CREATE POLICY "system" ON "system_release" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);