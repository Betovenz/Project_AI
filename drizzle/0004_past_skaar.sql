CREATE TABLE `generation_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`queue_item_id` text NOT NULL,
	`scene_id` text,
	`event_type` text NOT NULL,
	`level` text DEFAULT 'info' NOT NULL,
	`step` text,
	`message` text NOT NULL,
	`error_message` text,
	`detail_json` text DEFAULT '{}' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`queue_item_id`) REFERENCES `queue_items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scene_id`) REFERENCES `scenes`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "generation_logs_event_type_check" CHECK("generation_logs"."event_type" in (
        'character.started', 'character.accepted', 'character.completed',
        'character.reference.started', 'character.reference.completed',
        'flow.project.created',
        'scene.image.started', 'scene.image.accepted', 'scene.image.completed',
        'scene.video.started', 'scene.video.accepted', 'scene.video.completed',
        'queue.finalizing', 'queue.merge.completed', 'queue.completed', 'queue.failed', 'queue.stopped'
      )),
	CONSTRAINT "generation_logs_level_check" CHECK("generation_logs"."level" in ('info', 'error'))
);
--> statement-breakpoint
CREATE INDEX `generation_logs_project_created_idx` ON `generation_logs` (`project_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `generation_logs_queue_item_id_idx` ON `generation_logs` (`queue_item_id`);