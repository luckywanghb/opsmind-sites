CREATE TABLE `config_preview_snapshots` (
	`preview_id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`snapshot_id` text NOT NULL,
	`snapshot_json` text NOT NULL,
	`draft_revision` integer NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT "config_preview_snapshots_revision_check" CHECK("config_preview_snapshots"."draft_revision" >= 0)
);
--> statement-breakpoint
CREATE INDEX `config_preview_snapshots_owner_created_idx` ON `config_preview_snapshots` (`owner_user_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `config_preview_snapshots_owner_snapshot_unique` ON `config_preview_snapshots` (`owner_user_id`,`snapshot_id`);