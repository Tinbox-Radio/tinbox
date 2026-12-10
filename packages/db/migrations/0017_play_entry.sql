ALTER TABLE "play" ADD COLUMN "entry_id" text;--> statement-breakpoint
CREATE INDEX "play_station_box_idx" ON "play" USING btree ("org_id","station_id","started_at") WHERE "play"."source" = 'box';--> statement-breakpoint
ALTER TABLE "play" ADD CONSTRAINT "play_entry_only_with_part" CHECK ("play"."entry_id" is null or ("play"."part" is not null and "play"."entry_id" <> ''));