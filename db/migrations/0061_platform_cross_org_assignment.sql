ALTER TABLE `student_tutor` ADD `assigned_by` bigint unsigned NULL;
--> statement-breakpoint
ALTER TABLE `student_tutor` ADD INDEX `student_tutor_assigned_by_idx` (`assigned_by`);
