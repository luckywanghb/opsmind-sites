CREATE TABLE `simulated_work_orders` (
	`work_order_id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`thread_id` text NOT NULL,
	`handoff_id` text NOT NULL,
	`client_request_id` text,
	`status` text NOT NULL,
	`current_node` text NOT NULL,
	`current_handler` text NOT NULL,
	`problem_summary` text NOT NULL,
	`impact_objects_json` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "simulated_work_orders_status_check" CHECK("simulated_work_orders"."status" in ('PENDING', 'IN_PROGRESS', 'PENDING_ACCEPTANCE', 'CLOSED'))
);
--> statement-breakpoint
CREATE INDEX `simulated_work_orders_owner_thread_idx` ON `simulated_work_orders` (`owner_user_id`,`thread_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `simulated_work_orders_owner_handoff_unique` ON `simulated_work_orders` (`owner_user_id`,`handoff_id`);