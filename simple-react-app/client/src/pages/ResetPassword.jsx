import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import getErrorMessage from "../api/getErrorMessage";

export default function ResetPassword() {
  const { token } = useParams();
  const { resetPassword } = useAuth();
  const [form, setForm] = useState({ password: "", confirmPassword: "" });
  const [status, setStatus] = useState({ loading: false, error: "", message: "" });

  function handleChange(e) {
    setForm((f) => ({ ...f, [e.target.name]: e.target.value }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (form.password !== form.confirmPassword) {
      setStatus({ loading: false, error: "Passwords do not match.", message: "" });
      return;
    }
    setStatus({ loading: true, error: "", message: "" });
    try {
      const message = await resetPassword(token, form.password);
      setStatus({ loading: false, error: "", message });
    } catch (err) {
      setStatus({ loading: false, error: getErrorMessage(err), message: "" });
    }
  }

  return (
    <div className="auth-card">
      <h1>Reset password</h1>

      {status.message ? (
        <>
          <p className="status-message success">{status.message}</p>
          <p className="auth-switch">
            <Link to="/login">Continue to log in</Link>
          </p>
        </>
      ) : (
        <form onSubmit={handleSubmit}>
          <label htmlFor="password">New password</label>
          <input
            id="password"
            name="password"
            type="password"
            value={form.password}
            onChange={handleChange}
            required
            autoComplete="new-password"
            minLength={8}
          />

          <label htmlFor="confirmPassword">Confirm new password</label>
          <input
            id="confirmPassword"
            name="confirmPassword"
            type="password"
            value={form.confirmPassword}
            onChange={handleChange}
            required
            autoComplete="new-password"
            minLength={8}
          />
          <p className="hint">At least 8 characters, with an uppercase letter, a lowercase letter, and a number.</p>

          {status.error && <p className="status-message error">{status.error}</p>}

          <button type="submit" disabled={status.loading}>
            {status.loading ? "Resetting…" : "Reset password"}
          </button>
        </form>
      )}
    </div>
  );
}
