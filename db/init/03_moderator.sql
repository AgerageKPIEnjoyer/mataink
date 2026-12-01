-- Service moderator account (ТЗ 4.1.2-22: the role is assigned outside the application).
-- Runs once, after 02_reference_data.sql. A moderator has no author_profile and keeps the default balance 0.
--
-- Only the bcrypt hash is stored here. To change the password, generate a new hash with
--   node scripts/hash-password.mjs "<password>"
-- The development credentials are documented in README.md ("Dev accounts"). Do not use them outside local development.
-- db/init/99_dev_seed.sql must not insert this account again.

INSERT INTO users (email, password_hash, nickname, role)
VALUES (
    'moderator@mataink.local',
    '$2b$12$wFIh.W9hQkPFPRtkEOvMaOPVAL3FbRHoggevuHhtEphc/5N9.LQn2',
    'Pedro',
    'moderator'
);
