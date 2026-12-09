ALTER TABLE "media_file" ADD COLUMN "analysis" jsonb;--> statement-breakpoint
ALTER TABLE "media_file" ADD COLUMN "analysis_version" integer;--> statement-breakpoint
ALTER TABLE "media_file" ADD COLUMN "analysed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "media_file" ADD COLUMN "duration_ms" integer;--> statement-breakpoint
ALTER TABLE "media_file" ADD COLUMN "loudness_lufs" double precision;--> statement-breakpoint
ALTER TABLE "media_file" ADD COLUMN "faults" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
CREATE INDEX "media_file_faults_idx" ON "media_file" USING gin ("faults");--> statement-breakpoint
ALTER TABLE "media_file" ADD CONSTRAINT "media_file_analysis_whole" CHECK (("media_file"."analysis" is null) = ("media_file"."analysis_version" is null) and ("media_file"."analysis" is null) = ("media_file"."analysed_at" is null));--> statement-breakpoint
ALTER TABLE "media_file" ADD CONSTRAINT "media_file_analysis_is_object" CHECK ("media_file"."analysis" is null or jsonb_typeof("media_file"."analysis") = 'object');--> statement-breakpoint
ALTER TABLE "media_file" ADD CONSTRAINT "media_file_not_analysed_has_no_results" CHECK ("media_file"."analysis" is not null or ("media_file"."duration_ms" is null and "media_file"."loudness_lufs" is null and "media_file"."faults" = '{}'));--> statement-breakpoint
ALTER TABLE "media_file" ADD CONSTRAINT "media_file_duration_not_negative" CHECK ("media_file"."duration_ms" >= 0);