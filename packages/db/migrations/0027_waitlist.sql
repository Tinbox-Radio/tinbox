CREATE TABLE "waitlist" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"station" text,
	"country" text,
	"language" text NOT NULL,
	"joined_at" timestamp with time zone NOT NULL,
	"asked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "waitlist_email_form" CHECK ("waitlist"."email" = lower("waitlist"."email") and "waitlist"."email" ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
	CONSTRAINT "waitlist_email_length" CHECK (length("waitlist"."email") <= 254),
	CONSTRAINT "waitlist_station_length" CHECK (length("waitlist"."station") between 1 and 120),
	CONSTRAINT "waitlist_country_form" CHECK ("waitlist"."country" ~ '^[A-Z]{2}$'),
	CONSTRAINT "waitlist_language_form" CHECK ("waitlist"."language" ~ '^[a-z]{2}(-[A-Z]{2})?$')
);
--> statement-breakpoint
ALTER TABLE "waitlist" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "waitlist_email_idx" ON "waitlist" USING btree ("email");--> statement-breakpoint
CREATE POLICY "system" ON "waitlist" AS PERMISSIVE FOR ALL TO "tinbox_system" USING (true) WITH CHECK (true);