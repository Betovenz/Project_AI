CREATE TABLE `app_preferences` (
	`key` text PRIMARY KEY NOT NULL,
	`value_json` text NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
ALTER TABLE `projects` ADD `scene_count` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `projects` ADD `cinematic_mood` text DEFAULT 'ดราม่า' NOT NULL;
--> statement-breakpoint
ALTER TABLE `projects` ADD `custom_mood` text DEFAULT '' NOT NULL;
