CREATE TABLE `immich_keys` (
	`user_id` text PRIMARY KEY NOT NULL,
	`key_enc` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
