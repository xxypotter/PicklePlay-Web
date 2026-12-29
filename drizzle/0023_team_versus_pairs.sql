ALTER TYPE "public"."session_format" ADD VALUE 'versus_pairs';--> statement-breakpoint
ALTER TABLE "matches" ADD COLUMN "pair_game" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "group_pairs" integer[];--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN "group_no" integer;--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN "seat_no" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "signups_seat_idx" ON "signups" USING btree ("session_id","side","group_no","seat_no");