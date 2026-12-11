ALTER TABLE feedback ADD COLUMN topic TEXT CHECK(topic IN ('attendance','conduct'));
