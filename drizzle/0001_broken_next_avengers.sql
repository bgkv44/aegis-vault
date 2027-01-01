CREATE TYPE "public"."recovery_request_status" AS ENUM('pending', 'confirmed', 'completed', 'cancelled', 'expired', 'failed');--> statement-breakpoint
CREATE TABLE "vault_recovery_request" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"initiated_by" text,
	"status" "recovery_request_status" DEFAULT 'pending' NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"notified_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vault_recovery_request_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "vault_recovery_request" ADD CONSTRAINT "vault_recovery_request_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vault_recovery_request" ADD CONSTRAINT "vault_recovery_request_initiated_by_user_id_fk" FOREIGN KEY ("initiated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "vault_recovery_request_one_active_idx" ON "vault_recovery_request" USING btree ("user_id") WHERE "vault_recovery_request"."status" IN ('pending', 'confirmed');--> statement-breakpoint
CREATE INDEX "vault_recovery_request_user_created_idx" ON "vault_recovery_request" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "vault_recovery_request_status_expires_idx" ON "vault_recovery_request" USING btree ("status","expires_at");