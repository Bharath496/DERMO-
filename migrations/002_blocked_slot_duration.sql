ALTER TABLE blocked_slots ADD COLUMN end_time TEXT NOT NULL DEFAULT '00:00';
UPDATE blocked_slots SET end_time = printf('%02d:%02d', (CAST(substr(start_time,1,2) AS INTEGER)*60 + CAST(substr(start_time,4,2) AS INTEGER) + 60) / 60, (CAST(substr(start_time,1,2) AS INTEGER)*60 + CAST(substr(start_time,4,2) AS INTEGER) + 60) % 60);
