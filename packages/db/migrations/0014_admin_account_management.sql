-- Dashboard account management (apps/admin-api/src/routes/adminUsers.ts): a superadmin can add,
-- change (username, password) and remove regular 'admin' accounts from the dashboard. The route is
-- superadmin-only (middleware.ts 404s everyone else, and the handler checks again). The grants
-- and the trigger below are a third, database-level gate, so even a bug in the API can't use
-- admin_api_role to create a superadmin, promote anyone, or touch a superadmin account.

-- New accounts: no INSERT on role, so the column's default ('admin') always applies.
GRANT INSERT (admin_user_id, username, password_hash, created_at, disabled) ON admin_users TO admin_api_role;

-- Changes: username, password and disabled ("removed") only. No UPDATE on role, so no promotion
-- or demotion. No DELETE: a removed account is disabled, which keeps its audit history intact
-- (admin_audit_log.admin_user_id references it) and keeps its username from being reused.
GRANT UPDATE (username, password_hash, disabled) ON admin_users TO admin_api_role;

-- admin_api_role must never change a superadmin account's username, password or disabled flag.
-- (It still updates last_login_at when a superadmin signs in.) Superadmin accounts stay managed
-- on the server with `pnpm create-superadmin`, which connects as the database superuser.
CREATE OR REPLACE FUNCTION admin_users_protect_superadmin() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_user = 'admin_api_role' AND OLD.role = 'superadmin' AND (
       NEW.username IS DISTINCT FROM OLD.username
    OR NEW.password_hash IS DISTINCT FROM OLD.password_hash
    OR NEW.disabled IS DISTINCT FROM OLD.disabled) THEN
    RAISE EXCEPTION 'superadmin accounts cannot be changed from the dashboard'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS admin_users_protect_superadmin ON admin_users;
CREATE TRIGGER admin_users_protect_superadmin
  BEFORE UPDATE ON admin_users
  FOR EACH ROW EXECUTE FUNCTION admin_users_protect_superadmin();
