CREATE TABLE `characters` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text,
	`name` text NOT NULL,
	`role` text DEFAULT '' NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`appearance_prompt` text DEFAULT '' NOT NULL,
	`voice_notes` text DEFAULT '' NOT NULL,
	`reference_asset_url` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `characters_project_id_idx` ON `characters` (`project_id`);--> statement-breakpoint
CREATE INDEX `characters_name_idx` ON `characters` (`name`);--> statement-breakpoint
CREATE TABLE `drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`story_title` text DEFAULT '' NOT NULL,
	`premise` text DEFAULT '' NOT NULL,
	`content_json` text DEFAULT '{}' NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "drafts_revision_check" CHECK("drafts"."revision" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `drafts_project_id_unique` ON `drafts` (`project_id`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`career` text NOT NULL,
	`summary` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "projects_status_check" CHECK("projects"."status" in ('draft', 'queued', 'processing', 'stopped', 'completed', 'failed'))
);
--> statement-breakpoint
CREATE INDEX `projects_updated_at_idx` ON `projects` (`updated_at`);--> statement-breakpoint
CREATE TABLE `queue_items` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`position` integer NOT NULL,
	`provider` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`snapshot_json` text NOT NULL,
	`error_message` text,
	`enqueued_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`started_at` text,
	`stopped_at` text,
	`completed_at` text,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "queue_items_position_check" CHECK("queue_items"."position" >= 1),
	CONSTRAINT "queue_items_provider_check" CHECK("queue_items"."provider" in ('google-flow', 'grok')),
	CONSTRAINT "queue_items_status_check" CHECK("queue_items"."status" in ('queued', 'processing', 'stopped', 'completed', 'failed'))
);
--> statement-breakpoint
CREATE INDEX `queue_items_order_idx` ON `queue_items` (`status`,`position`);--> statement-breakpoint
CREATE INDEX `queue_items_project_id_idx` ON `queue_items` (`project_id`);--> statement-breakpoint
CREATE TABLE `results` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`scene_id` text,
	`queue_item_id` text,
	`provider` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`output_url` text,
	`duration_seconds` integer,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`error_message` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scene_id`) REFERENCES `scenes`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`queue_item_id`) REFERENCES `queue_items`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "results_provider_check" CHECK("results"."provider" in ('google-flow', 'grok')),
	CONSTRAINT "results_status_check" CHECK("results"."status" in ('pending', 'processing', 'completed', 'failed'))
);
--> statement-breakpoint
CREATE INDEX `results_project_id_idx` ON `results` (`project_id`);--> statement-breakpoint
CREATE INDEX `results_queue_item_id_idx` ON `results` (`queue_item_id`);--> statement-breakpoint
CREATE TABLE `saved_inputs` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text,
	`kind` text NOT NULL,
	`label` text NOT NULL,
	`value_json` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `saved_inputs_kind_label_idx` ON `saved_inputs` (`kind`,`label`);--> statement-breakpoint
CREATE INDEX `saved_inputs_project_id_idx` ON `saved_inputs` (`project_id`);--> statement-breakpoint
CREATE TABLE `scenes` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`scene_number` integer NOT NULL,
	`title` text NOT NULL,
	`narrative` text DEFAULT '' NOT NULL,
	`visual_prompt` text DEFAULT '' NOT NULL,
	`duration_seconds` integer DEFAULT 8 NOT NULL,
	`character_ids_json` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "scenes_number_check" CHECK("scenes"."scene_number" >= 1),
	CONSTRAINT "scenes_duration_check" CHECK("scenes"."duration_seconds" = 8),
	CONSTRAINT "scenes_status_check" CHECK("scenes"."status" in ('draft', 'queued', 'processing', 'completed', 'failed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `scenes_project_number_unique` ON `scenes` (`project_id`,`scene_number`);
--> statement-breakpoint
INSERT INTO `projects` (`id`, `title`, `career`, `summary`, `status`)
VALUES (
	'prj_career_story_001',
	'From Food Cart Cook to Restaurant Owner',
	'Restaurant owner',
	'A hopeful Career Story about Mali turning a small street-food cart into a neighborhood restaurant.',
	'draft'
);
--> statement-breakpoint
INSERT INTO `drafts` (`id`, `project_id`, `story_title`, `premise`, `content_json`, `revision`)
VALUES (
	'drf_career_story_001',
	'prj_career_story_001',
	'Mali''s Eight-Second Steps',
	'Each eight-second scene captures one decisive step in Mali''s path from food cart cook to restaurant owner.',
	'{"tone":"hopeful and cinematic","audience":"aspiring entrepreneurs","language":"English","format":"vertical 9:16"}',
	1
);
--> statement-breakpoint
INSERT INTO `characters` (`id`, `project_id`, `name`, `role`, `description`, `appearance_prompt`, `voice_notes`)
VALUES
	(
		'chr_mali_001',
		'prj_career_story_001',
		'Mali',
		'Protagonist',
		'A determined street-food cook building her first restaurant.',
		'Thai woman in her early thirties, indigo apron, warm confident expression, consistent cinematic realism.',
		'Warm, grounded, quietly ambitious.'
	),
	(
		'chr_uncle_somchai_001',
		'prj_career_story_001',
		'Uncle Somchai',
		'Mentor',
		'A longtime customer who encourages Mali to take the next step.',
		'Thai man in his sixties, silver hair, pale linen shirt, kind eyes, consistent cinematic realism.',
		'Gentle and reassuring.'
	);
--> statement-breakpoint
INSERT INTO `scenes` (`id`, `project_id`, `scene_number`, `title`, `narrative`, `visual_prompt`, `duration_seconds`, `character_ids_json`, `status`)
VALUES
	(
		'scn_career_story_001_01',
		'prj_career_story_001',
		1,
		'Before Sunrise',
		'Mali opens her food cart before dawn while the city wakes around her.',
		'Vertical cinematic shot, Bangkok street before sunrise, Mali raises the shutters of a modest food cart, steam catching warm light, purposeful camera push-in.',
		8,
		'["chr_mali_001"]',
		'draft'
	),
	(
		'scn_career_story_001_02',
		'prj_career_story_001',
		2,
		'The First Yes',
		'Uncle Somchai tastes her signature dish and points to an empty shop across the street.',
		'Vertical cinematic two-shot at a busy food cart, Uncle Somchai smiles after tasting the dish and gestures toward a small vacant storefront, lively natural motion.',
		8,
		'["chr_mali_001","chr_uncle_somchai_001"]',
		'draft'
	),
	(
		'scn_career_story_001_03',
		'prj_career_story_001',
		3,
		'Doors Open',
		'Mali turns the sign on her own restaurant as her first customers arrive.',
		'Vertical cinematic reveal, Mali in the doorway of a bright neighborhood restaurant turns an OPEN sign, customers approach, triumphant but intimate golden-hour light.',
		8,
		'["chr_mali_001"]',
		'draft'
	);
--> statement-breakpoint
INSERT INTO `saved_inputs` (`id`, `project_id`, `kind`, `label`, `value_json`)
VALUES (
	'sin_career_tone_001',
	'prj_career_story_001',
	'tone',
	'Hopeful cinematic career story',
	'{"tone":"hopeful","style":"cinematic realism","pacing":"decisive eight-second beats"}'
);
