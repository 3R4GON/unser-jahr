ALTER TABLE `photos` ADD `lat` real;--> statement-breakpoint
ALTER TABLE `photos` ADD `lng` real;--> statement-breakpoint
ALTER TABLE `photos` ADD `geo_checked` integer DEFAULT false NOT NULL;