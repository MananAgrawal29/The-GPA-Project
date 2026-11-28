CREATE TYPE "public"."task_priority" AS ENUM('low', 'normal', 'high', 'urgent');--> statement-breakpoint
CREATE TYPE "public"."task_status" AS ENUM('inbox', 'todo', 'in_progress', 'done');--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"notes" text,
	"status" "task_status" DEFAULT 'inbox' NOT NULL,
	"priority" "task_priority" DEFAULT 'normal' NOT NULL,
	"due_date" date,
	"scheduled_date" date,
	"scheduled_time" time,
	"estimated_minutes" integer,
	"semester_id" uuid,
	"subject_id" uuid,
	"completed_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tasks_title_not_blank" CHECK ("tasks"."title" ~ '[^[:space:]]'),
	CONSTRAINT "tasks_title_length" CHECK (char_length("tasks"."title") between 1 and 200),
	CONSTRAINT "tasks_notes_not_blank" CHECK ("tasks"."notes" is null or "tasks"."notes" ~ '[^[:space:]]'),
	CONSTRAINT "tasks_notes_length" CHECK ("tasks"."notes" is null or char_length("tasks"."notes") between 1 and 2000),
	CONSTRAINT "tasks_estimated_minutes_range" CHECK ("tasks"."estimated_minutes" is null or "tasks"."estimated_minutes" between 1 and 1440),
	CONSTRAINT "tasks_scheduled_time_requires_date" CHECK ("tasks"."scheduled_time" is null or "tasks"."scheduled_date" is not null),
	CONSTRAINT "tasks_subject_requires_semester" CHECK ("tasks"."subject_id" is null or "tasks"."semester_id" is not null),
	CONSTRAINT "tasks_done_has_completed_at" CHECK ("tasks"."status" <> 'done' or "tasks"."completed_at" is not null),
	CONSTRAINT "tasks_completed_at_only_when_done" CHECK ("tasks"."completed_at" is null or "tasks"."status" = 'done')
);
--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_semester_owner_fk" FOREIGN KEY ("semester_id","user_id") REFERENCES "public"."semesters"("id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_subject_owner_fk" FOREIGN KEY ("subject_id","semester_id","user_id") REFERENCES "public"."subjects"("id","semester_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tasks_user_id_created_at_idx" ON "tasks" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "tasks_user_id_status_idx" ON "tasks" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "tasks_user_id_due_date_idx" ON "tasks" USING btree ("user_id","due_date");--> statement-breakpoint
CREATE INDEX "tasks_semester_id_idx" ON "tasks" USING btree ("semester_id");--> statement-breakpoint
CREATE INDEX "tasks_subject_id_idx" ON "tasks" USING btree ("subject_id");