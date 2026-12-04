CREATE TABLE `photo_crops` (
	`user_id` text NOT NULL,
	`photo_id` text NOT NULL,
	`aspect_w` integer NOT NULL,
	`aspect_h` integer NOT NULL,
	`x` real NOT NULL,
	`y` real NOT NULL,
	`w` real NOT NULL,
	`h` real NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `photo_id`, `aspect_w`, `aspect_h`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`photo_id`) REFERENCES `photos`(`id`) ON UPDATE no action ON DELETE cascade
);
