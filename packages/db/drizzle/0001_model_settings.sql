CREATE TABLE `model_settings` (
	`model` text PRIMARY KEY NOT NULL,
	`num_ctx` integer,
	`think_default` integer,
	`updated_at` integer NOT NULL
);
