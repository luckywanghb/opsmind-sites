CREATE TABLE `agent_runs` (
	`run_id` text PRIMARY KEY NOT NULL,
	`request_id` text NOT NULL,
	`owner_user_id` text NOT NULL,
	`thread_id` text,
	`lifecycle_status` text NOT NULL,
	`agent_terminal_status` text,
	`input_message` text NOT NULL,
	`source_context_json` text NOT NULL,
	`understanding_json` text,
	`decision_json` text,
	`final_reply` text,
	`handoff_json` text,
	`started_at` text NOT NULL,
	`completed_at` text,
	`duration_ms` real,
	`error_code` text,
	`runtime_metadata_json` text NOT NULL,
	CONSTRAINT "agent_runs_lifecycle_status_check" CHECK("agent_runs"."lifecycle_status" in ('STARTED', 'SUCCEEDED', 'FAILED'))
);
--> statement-breakpoint
CREATE INDEX `agent_runs_owner_started_idx` ON `agent_runs` (`owner_user_id`,`started_at`);--> statement-breakpoint
CREATE INDEX `agent_runs_owner_thread_idx` ON `agent_runs` (`owner_user_id`,`thread_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `agent_runs_request_id_unique` ON `agent_runs` (`request_id`);--> statement-breakpoint
CREATE TABLE `conversation_checkpoints` (
	`thread_id` text PRIMARY KEY NOT NULL,
	`revision` integer NOT NULL,
	`checkpoint_json` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`thread_id`) REFERENCES `conversation_threads`(`thread_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "conversation_checkpoints_revision_check" CHECK("conversation_checkpoints"."revision" >= 1)
);
--> statement-breakpoint
CREATE TABLE `conversation_schema_metadata` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `conversation_threads` (
	`thread_id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`status` text NOT NULL,
	`original_query` text NOT NULL,
	`previous_resolution_status` text NOT NULL,
	`latest_run_id` text NOT NULL,
	`turn_count` integer NOT NULL,
	`revision` integer NOT NULL,
	`active_run_id` text,
	CONSTRAINT "conversation_threads_turn_count_check" CHECK("conversation_threads"."turn_count" >= 0),
	CONSTRAINT "conversation_threads_revision_check" CHECK("conversation_threads"."revision" >= 0),
	CONSTRAINT "conversation_threads_status_check" CHECK("conversation_threads"."status" in ('ACTIVE', 'WAITING_USER', 'RESOLVED', 'TRANSFERRED', 'CLOSED')),
	CONSTRAINT "conversation_threads_resolution_check" CHECK("conversation_threads"."previous_resolution_status" in ('UNKNOWN', 'UNRESOLVED', 'PARTIALLY_RESOLVED', 'RESOLVED'))
);
--> statement-breakpoint
CREATE INDEX `conversation_threads_owner_updated_idx` ON `conversation_threads` (`owner_user_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `conversation_turns` (
	`turn_id` text PRIMARY KEY NOT NULL,
	`thread_id` text NOT NULL,
	`sequence` integer NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`request_id` text NOT NULL,
	`run_id` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`thread_id`) REFERENCES `conversation_threads`(`thread_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "conversation_turns_sequence_check" CHECK("conversation_turns"."sequence" >= 1),
	CONSTRAINT "conversation_turns_role_check" CHECK("conversation_turns"."role" in ('USER', 'ASSISTANT'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `conversation_turns_thread_sequence_unique` ON `conversation_turns` (`thread_id`,`sequence`);--> statement-breakpoint
CREATE TABLE `evidence_records` (
	`run_id` text NOT NULL,
	`sequence` integer NOT NULL,
	`evidence_id` text NOT NULL,
	`evidence_json` text NOT NULL,
	PRIMARY KEY(`run_id`, `sequence`),
	FOREIGN KEY (`run_id`) REFERENCES `agent_runs`(`run_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "evidence_records_sequence_check" CHECK("evidence_records"."sequence" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `evidence_records_run_evidence_unique` ON `evidence_records` (`run_id`,`evidence_id`);--> statement-breakpoint
CREATE TABLE `run_steps` (
	`run_id` text NOT NULL,
	`sequence` integer NOT NULL,
	`node` text NOT NULL,
	`task` text NOT NULL,
	`profile` text NOT NULL,
	`status` text NOT NULL,
	`summary` text NOT NULL,
	PRIMARY KEY(`run_id`, `sequence`),
	FOREIGN KEY (`run_id`) REFERENCES `agent_runs`(`run_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "run_steps_sequence_check" CHECK("run_steps"."sequence" >= 0),
	CONSTRAINT "run_steps_status_check" CHECK("run_steps"."status" in ('completed', 'failed', 'blocked'))
);
--> statement-breakpoint
CREATE TABLE `schema_metadata` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `schema_metadata` (`key`, `value`) VALUES ('schema_version', '1');
--> statement-breakpoint
INSERT INTO `conversation_schema_metadata` (`key`, `value`) VALUES ('schema_version', '1');
