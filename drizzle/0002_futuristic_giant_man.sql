CREATE TYPE "public"."trusted_device_status" AS ENUM('active', 'disabled', 'revoked');--> statement-breakpoint
CREATE TABLE "trusted_device" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"public_key" text NOT NULL,
	"algorithm" text DEFAULT 'ECDSA-P256-SHA256' NOT NULL,
	"name" text NOT NULL,
	"browser" text NOT NULL,
	"os" text NOT NULL,
	"user_agent" text,
	"status" "trusted_device_status" DEFAULT 'active' NOT NULL,
	"enrolled_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_verified_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trusted_device_challenge" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"device_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"session_id" text NOT NULL,
	"purpose" text DEFAULT 'auto_unlock' NOT NULL,
	"origin" text NOT NULL,
	"challenge_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trusted_device_challenge_challenge_hash_unique" UNIQUE("challenge_hash")
);
--> statement-breakpoint
CREATE TABLE "trusted_device_envelope" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"device_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"vault_id" uuid NOT NULL,
	"ciphertext" text NOT NULL,
	"nonce" text NOT NULL,
	"algorithm" text DEFAULT 'AES-256-GCM' NOT NULL,
	"key_version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trusted_device_envelope_device_id_unique" UNIQUE("device_id")
);
--> statement-breakpoint
CREATE TABLE "trusted_device_session" (
	"device_id" uuid NOT NULL,
	"session_id" text NOT NULL,
	"user_id" text NOT NULL,
	"last_verified_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trusted_device_session_device_id_session_id_pk" PRIMARY KEY("device_id","session_id")
);
--> statement-breakpoint
ALTER TABLE "trusted_device" ADD CONSTRAINT "trusted_device_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trusted_device_challenge" ADD CONSTRAINT "trusted_device_challenge_device_id_trusted_device_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."trusted_device"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trusted_device_challenge" ADD CONSTRAINT "trusted_device_challenge_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trusted_device_challenge" ADD CONSTRAINT "trusted_device_challenge_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trusted_device_envelope" ADD CONSTRAINT "trusted_device_envelope_device_id_trusted_device_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."trusted_device"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trusted_device_envelope" ADD CONSTRAINT "trusted_device_envelope_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trusted_device_envelope" ADD CONSTRAINT "trusted_device_envelope_vault_id_vault_id_fk" FOREIGN KEY ("vault_id") REFERENCES "public"."vault"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trusted_device_session" ADD CONSTRAINT "trusted_device_session_device_id_trusted_device_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."trusted_device"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trusted_device_session" ADD CONSTRAINT "trusted_device_session_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trusted_device_session" ADD CONSTRAINT "trusted_device_session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "trusted_device_user_idx" ON "trusted_device" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "trusted_device_status_idx" ON "trusted_device" USING btree ("status");--> statement-breakpoint
CREATE INDEX "trusted_device_challenge_device_idx" ON "trusted_device_challenge" USING btree ("device_id");--> statement-breakpoint
CREATE INDEX "trusted_device_challenge_user_idx" ON "trusted_device_challenge" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "trusted_device_challenge_expires_idx" ON "trusted_device_challenge" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "trusted_device_envelope_user_idx" ON "trusted_device_envelope" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "trusted_device_session_session_idx" ON "trusted_device_session" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "trusted_device_session_user_idx" ON "trusted_device_session" USING btree ("user_id");