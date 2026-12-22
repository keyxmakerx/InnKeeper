-- The version its record had when a picture arrived. Until the record is saved
-- again, nothing can tell whether the picture is about to be used.
ALTER TABLE blobs ADD COLUMN record_version INTEGER NOT NULL DEFAULT 0;
