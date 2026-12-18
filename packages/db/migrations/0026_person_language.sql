CREATE TYPE "public"."language" AS ENUM('en', 'nl');--> statement-breakpoint
ALTER TABLE "auth_user" ADD COLUMN "language" "language";