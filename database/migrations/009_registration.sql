-- Заявка хранится до решения администратора. У неё нет прав и сеансов.
BEGIN;
CREATE TABLE project.registration_requests (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    full_name text NOT NULL CHECK (length(btrim(full_name)) BETWEEN 2 AND 150),
    email text NOT NULL CHECK (length(btrim(email)) BETWEEN 3 AND 254),
    login text NOT NULL CHECK (length(btrim(login)) BETWEEN 3 AND 128),
    password_hash text NOT NULL CHECK (btrim(password_hash) <> ''),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX uq_registration_login ON project.registration_requests (lower(login));
CREATE UNIQUE INDEX uq_registration_email ON project.registration_requests (lower(email));
REVOKE ALL ON project.registration_requests FROM PUBLIC;
COMMIT;
