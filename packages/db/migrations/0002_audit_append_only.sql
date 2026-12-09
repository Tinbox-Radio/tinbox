-- The audit trail is append-only: rows are written and read, never changed or removed.
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_log FROM tinbox_app, tinbox_system;
