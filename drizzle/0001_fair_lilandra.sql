CREATE TABLE `config_active` (
	`owner_user_id` text PRIMARY KEY NOT NULL,
	`version_id` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `config_active_version_idx` ON `config_active` (`version_id`);--> statement-breakpoint
CREATE TABLE `config_drafts` (
	`owner_user_id` text PRIMARY KEY NOT NULL,
	`revision` integer NOT NULL,
	`draft_json` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "config_drafts_revision_check" CHECK("config_drafts"."revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE `config_versions` (
	`version_id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`snapshot_id` text NOT NULL,
	`schema_version` integer NOT NULL,
	`snapshot_json` text NOT NULL,
	`created_at` text NOT NULL,
	`published_at` text NOT NULL,
	`restored_from_version_id` text,
	CONSTRAINT "config_versions_schema_version_check" CHECK("config_versions"."schema_version" = 1)
);
--> statement-breakpoint
CREATE INDEX `config_versions_owner_published_idx` ON `config_versions` (`owner_user_id`,`published_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `config_versions_owner_snapshot_unique` ON `config_versions` (`owner_user_id`,`snapshot_id`);--> statement-breakpoint
CREATE TABLE `run_feedback` (
	`feedback_id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`owner_user_id` text NOT NULL,
	`classification` text NOT NULL,
	`expected_result` text NOT NULL,
	`note` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "run_feedback_classification_check" CHECK("run_feedback"."classification" in ('INCORRECT', 'INCOMPLETE', 'UNSUPPORTED', 'WRONG_TOOL', 'WRONG_ROUTING', 'OTHER'))
);
--> statement-breakpoint
CREATE INDEX `run_feedback_owner_created_idx` ON `run_feedback` (`owner_user_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `run_feedback_owner_run_unique` ON `run_feedback` (`owner_user_id`,`run_id`);