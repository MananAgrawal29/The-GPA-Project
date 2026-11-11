CREATE TYPE "public"."attendance_status" AS ENUM('present', 'absent', 'excused');--> statement-breakpoint
CREATE TABLE "attendance_record_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"attendance_record_id" uuid NOT NULL,
	"semester_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"actor_user_id" text NOT NULL,
	"previous_status" "attendance_status",
	"previous_note" text,
	"new_status" "attendance_status" NOT NULL,
	"new_note" text,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_record_history_previous_note_length" CHECK ("attendance_record_history"."previous_note" is null or char_length(btrim("attendance_record_history"."previous_note")) between 1 and 200),
	CONSTRAINT "attendance_record_history_new_note_length" CHECK ("attendance_record_history"."new_note" is null or char_length(btrim("attendance_record_history"."new_note")) between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "attendance_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"occurrence_id" uuid NOT NULL,
	"semester_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"status" "attendance_status" NOT NULL,
	"marked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_records_occurrence_id_unique" UNIQUE("occurrence_id"),
	CONSTRAINT "attendance_records_id_semester_id_user_id_unique" UNIQUE("id","semester_id","user_id"),
	CONSTRAINT "attendance_records_note_length" CHECK ("attendance_records"."note" is null or char_length(btrim("attendance_records"."note")) between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "attendance_record_history" ADD CONSTRAINT "attendance_record_history_record_owner_fk" FOREIGN KEY ("attendance_record_id","semester_id","user_id") REFERENCES "public"."attendance_records"("id","semester_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_record_history" ADD CONSTRAINT "attendance_record_history_actor_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_record_history" ADD CONSTRAINT "attendance_record_history_semester_owner_fk" FOREIGN KEY ("semester_id","user_id") REFERENCES "public"."semesters"("id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_occurrence_owner_fk" FOREIGN KEY ("occurrence_id","semester_id","user_id") REFERENCES "public"."class_occurrences"("id","semester_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_semester_owner_fk" FOREIGN KEY ("semester_id","user_id") REFERENCES "public"."semesters"("id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attendance_record_history_record_id_idx" ON "attendance_record_history" USING btree ("attendance_record_id","changed_at","id");--> statement-breakpoint
CREATE INDEX "attendance_record_history_semester_id_user_id_idx" ON "attendance_record_history" USING btree ("semester_id","user_id");--> statement-breakpoint
CREATE INDEX "attendance_record_history_actor_user_id_idx" ON "attendance_record_history" USING btree ("actor_user_id");--> statement-breakpoint
CREATE INDEX "attendance_records_user_id_semester_id_idx" ON "attendance_records" USING btree ("user_id","semester_id");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION attendance_record_history_immutable()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'attendance_record_history is append-only';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER attendance_record_history_no_update
  BEFORE UPDATE ON attendance_record_history
  FOR EACH ROW EXECUTE FUNCTION attendance_record_history_immutable();
--> statement-breakpoint
CREATE TRIGGER attendance_record_history_no_delete
  BEFORE DELETE ON attendance_record_history
  FOR EACH ROW EXECUTE FUNCTION attendance_record_history_immutable();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION attendance_records_marked_at_immutable()
RETURNS trigger AS $$
BEGIN
  IF NEW.marked_at IS DISTINCT FROM OLD.marked_at THEN
    RAISE EXCEPTION 'attendance_records.marked_at is immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER attendance_records_marked_at_no_update
  BEFORE UPDATE ON attendance_records
  FOR EACH ROW EXECUTE FUNCTION attendance_records_marked_at_immutable();
