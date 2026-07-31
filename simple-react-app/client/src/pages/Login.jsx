import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import getErrorMessage from "../api/getErrorMessage";

export default function Login() {
  const { login, resendVerification } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ email: "", password: "" });
  const [status, setStatus] = useState({ loading: false, error: "", unverified: false, resent: "" });

  function handleChange(e) {
    setForm((f) => ({ ...f, [e.target.name]: e.target.value }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setStatus({ loading: true, error: "", unverified: false, resent: "" });
    try {
      await login(form);
      navigate("/dashboard");
    } catch (err) {
      setStatus({
        loading: false,
        error: getErrorMessage(err),
        unverified: err?.response?.status === 403,
        resent: "",
      });
    }
  }

  async function handleResend() {
    const message = await resendVerification(form.email);
    setStatus((s) => ({ ...s, resent: message }));
  }

  return (
    <div className="auth-card">
      <h1>Log in</h1>

      <form onSubmit={handleSubmit}>
        <label htmlFor="email">Email</label>
        <input
          id="email"
          name="email"
          type="email"
          value={form.email}
          onChange={handleChange}
          required
          autoComplete="email"
        />

        <label htmlFor="password">Password</label>
        <input
          id="password"
          name="password"
          type="password"
          value={form.password}
          onChange={handleChange}
          required
          autoComplete="current-password"
        />

        {status.error && <p className="status-message error">{status.error}</p>}

        {status.unverified && !status.resent && (
          <button type="button" className="link-button" onClick={handleResend}>
            Resend verification email
          </button>
        )}
        {status.resent && <p className="status-message success">{status.resent}</p>}

        <button type="submit" disabled={status.loading}>
          {status.loading ? "Logging in…" : "Log in"}
        </button>
      </form>

      <p className="auth-switch">
        <Link to="/forgot-password">Forgot password?</Link>
      </p>
      <p className="auth-switch">
        Don't have an account? <Link to="/register">Sign up</Link>
      </p>
    </div>
  );
}
