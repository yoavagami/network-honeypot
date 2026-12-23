import { Fragment, useCallback, useEffect, useState, type FormEvent } from "react";
import { api, ApiError, type AdminAccount, type AdminUsersResponse } from "../api.js";

const PASSWORD_MIN = 12;
const USERNAME_RE = /^[A-Za-z0-9._-]{3,32}$/;

/** A random 20-character password from the browser's CSPRNG (no look-alike characters). */
function generatePassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = new Uint32Array(20);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

function checkPassword(password: string, confirm: string): string | null {
  if (password.length < PASSWORD_MIN) return `Password must be at least ${PASSWORD_MIN} characters.`;
  if (password.trim() !== password) return "Password can't start or end with a space.";
  if (password !== confirm) return "The two passwords don't match.";
  return null;
}

function PasswordFields({ password, confirm, show, onChange }: {
  password: string; confirm: string; show: boolean;
  onChange: (next: { password?: string; confirm?: string; show?: boolean }) => void;
}) {
  const type = show ? "text" : "password";
  return (
    <>
      <input type={type} placeholder={`Password (${PASSWORD_MIN}+ characters)`} value={password} autoComplete="new-password" onChange={(e) => onChange({ password: e.target.value })} />
      <input type={type} placeholder="Repeat password" value={confirm} autoComplete="new-password" onChange={(e) => onChange({ confirm: e.target.value })} />
      <button type="button" className="ghost" onClick={() => { const p = generatePassword(); onChange({ password: p, confirm: p, show: true }); }}>Generate</button>
      <label className="muted" style={{ fontSize: ".8rem" }}>
        <input type="checkbox" checked={show} onChange={(e) => onChange({ show: e.target.checked })} /> show
      </label>
    </>
  );
}

type Edit = { id: string; kind: "password" | "rename"; username: string; password: string; confirm: string; show: boolean };

/** Superadmin only: add, change and remove dashboard accounts. Routed behind RequireSuperadmin in
 * App.tsx; the API independently 404s anyone else and the database refuses changes to superadmins. */
export function AccountsPage() {
  const [data, setData] = useState<AdminUsersResponse | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ username: "", password: "", confirm: "", show: false });
  const [edit, setEdit] = useState<Edit | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoadError(false);
    api.adminUsers().then(setData).catch(() => setLoadError(true));
  }, []);
  useEffect(load, [load]);

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setNotice(null);
    try {
      await action();
      setNotice({ kind: "ok", text: success });
      load();
      return true;
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof ApiError ? err.message : "Something went wrong." });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    const username = form.username.trim();
    if (!USERNAME_RE.test(username)) return setNotice({ kind: "error", text: "Username must be 3–32 characters: letters, digits, dot, dash or underscore." });
    const err = checkPassword(form.password, form.confirm);
    if (err) return setNotice({ kind: "error", text: err });
    const shown = form.show ? ` Password: ${form.password}. Copy it now and give it to them privately; it won't be shown again.` : " Give them the password privately.";
    const ok = await run(() => api.createAdminUser(username, form.password), `Added '${username}'.${shown}`);
    if (ok) setForm({ username: "", password: "", confirm: "", show: false });
  }

  async function onSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!edit) return;
    if (edit.kind === "rename") {
      const username = edit.username.trim();
      if (!USERNAME_RE.test(username)) return setNotice({ kind: "error", text: "Username must be 3–32 characters: letters, digits, dot, dash or underscore." });
      if (await run(() => api.updateAdminUser(edit.id, { username }), `Renamed to '${username}'.`)) setEdit(null);
    } else {
      const err = checkPassword(edit.password, edit.confirm);
      if (err) return setNotice({ kind: "error", text: err });
      const shown = edit.show ? ` New password: ${edit.password}. Copy it now; it won't be shown again.` : "";
      if (await run(() => api.updateAdminUser(edit.id, { password: edit.password }), `Password changed for '${edit.username}'. They've been signed out everywhere.${shown}`)) setEdit(null);
    }
  }

  const startEdit = (a: AdminAccount, kind: Edit["kind"]) => {
    setConfirmRemove(null);
    setNotice(null);
    setEdit({ id: a.id, kind, username: a.username, password: "", confirm: "", show: false });
  };

  const fmt = (d: string | null) => (d ? new Date(d).toLocaleString() : "—");

  return (
    <div className="accounts">
      <div className="toolbar">
        <h1 style={{ marginRight: "auto" }}>Accounts</h1>
      </div>
      <p className="muted" style={{ marginTop: "-.5rem" }}>
        Dashboard logins. Only superadmins can see this page, add accounts, or change and remove them. Superadmin accounts are managed on the server.
      </p>

      {notice && (
        <div className={`banner ${notice.kind}`} style={{ display: "flex", gap: ".75rem", alignItems: "center" }}>
          <span style={{ marginRight: "auto", wordBreak: "break-all" }}>{notice.text}</span>
          <button className="ghost" type="button" onClick={() => setNotice(null)}>Dismiss</button>
        </div>
      )}
      {loadError && <div className="banner error">Couldn't load the accounts.</div>}

      <div className="panel">
        <h2>Add an admin account</h2>
        <form className="account-form" onSubmit={onCreate}>
          <input type="text" placeholder="Username" value={form.username} autoComplete="off" onChange={(e) => setForm({ ...form, username: e.target.value })} />
          <PasswordFields password={form.password} confirm={form.confirm} show={form.show} onChange={(n) => setForm({ ...form, ...n })} />
          <button className="primary" type="submit" disabled={busy}>Add account</button>
        </form>
        <p className="muted" style={{ fontSize: ".8rem", marginBottom: 0 }}>New accounts get the regular admin role: everything except the Access log and this page.</p>
      </div>

      {data && (
        <div className="panel">
          <h2>All accounts</h2>
          <table>
            <thead>
              <tr>
                <th>Username</th>
                <th>Role</th>
                <th>Status</th>
                <th>Last sign-in</th>
                <th>Signed-in sessions</th>
                <th>Created</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {data.accounts.map((a) => (
                <Fragment key={a.id}>
                  <tr className={a.disabled ? "removed" : edit?.id === a.id ? "editing" : undefined}>
                    <td className="mono">
                      {a.username} {a.username === data.viewer && <span className="badge info">you</span>}
                    </td>
                    <td><span className={`badge ${a.role === "superadmin" ? "critical" : "low"}`}>{a.role}</span></td>
                    <td>{a.disabled ? <span className="badge high">removed</span> : <span className="badge info">active</span>}</td>
                    <td className="mono">{fmt(a.lastLoginAt)}</td>
                    <td>{a.activeSessions}</td>
                    <td className="mono">{fmt(a.createdAt)}</td>
                    <td>
                      {!a.editable ? (
                        <span className="muted" style={{ fontSize: ".8rem" }}>managed on the server</span>
                      ) : a.disabled ? (
                        <div className="row-actions">
                          <button className="ghost" disabled={busy} onClick={() => run(() => api.restoreAdminUser(a.id), `Restored '${a.username}'. Set a new password if they need to sign in again.`)}>Restore</button>
                        </div>
                      ) : (
                        <div className="row-actions">
                          <button className="ghost" disabled={busy} onClick={() => startEdit(a, "password")}>Change password</button>
                          <button className="ghost" disabled={busy} onClick={() => startEdit(a, "rename")}>Rename</button>
                          {confirmRemove === a.id ? (
                            <>
                              <button className="ghost danger" disabled={busy} onClick={async () => { if (await run(() => api.removeAdminUser(a.id), `Removed '${a.username}' and signed them out.`)) setConfirmRemove(null); }}>Confirm remove</button>
                              <button className="ghost" onClick={() => setConfirmRemove(null)}>Cancel</button>
                            </>
                          ) : (
                            <button className="ghost danger" disabled={busy} onClick={() => { setEdit(null); setConfirmRemove(a.id); }}>Remove</button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                  {edit?.id === a.id && (
                    <tr className="editing">
                      <td colSpan={7}>
                        <form className="account-form" onSubmit={onSaveEdit}>
                          {edit.kind === "rename" ? (
                            <input type="text" value={edit.username} autoFocus onChange={(e) => setEdit({ ...edit, username: e.target.value })} />
                          ) : (
                            <PasswordFields password={edit.password} confirm={edit.confirm} show={edit.show} onChange={(n) => setEdit({ ...edit, ...n })} />
                          )}
                          <button className="primary" type="submit" disabled={busy}>{edit.kind === "rename" ? "Save username" : "Save password"}</button>
                          <button className="ghost" type="button" onClick={() => setEdit(null)}>Cancel</button>
                        </form>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
