ALTER TYPE "public"."session_format" ADD VALUE 'versus';--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "team_names" text[];--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN "side" integer;