CREATE TYPE "public"."play_ending" AS ENUM('complete', 'trimmed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."play_part" AS ENUM('clip', 'intro', 'bulletin', 'stale_bulletin', 'outro', 'fallback', 'filler');--> statement-breakpoint
ALTER TABLE "play" ADD COLUMN "feed_id" text;--> statement-breakpoint
ALTER TABLE "play" ADD COLUMN "part" "play_part";--> statement-breakpoint
ALTER TABLE "play" ADD COLUMN "ending" "play_ending";--> statement-breakpoint
ALTER TABLE "play" ADD CONSTRAINT "play_feed_fk" FOREIGN KEY ("org_id","station_id","feed_id") REFERENCES "public"."feed"("org_id","station_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play" ADD CONSTRAINT "play_item_or_feed" CHECK ("play"."item_id" is null or "play"."feed_id" is null);--> statement-breakpoint
ALTER TABLE "play" ADD CONSTRAINT "play_bulletin_has_feed" CHECK (("play"."feed_id" is not null) = coalesce("play"."part" in ('bulletin', 'stale_bulletin'), false));