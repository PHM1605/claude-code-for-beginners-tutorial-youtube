import { useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import getErrorMessage from "../api/getErrorMessage";

export default function Register() {
  const { register } = useAuth();
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [status, setStatus] = useState({ loading: false, error: "", message: "" });

  function handleChange(e) {
    setForm((f) => ({ ...f, [e.target.name]: e.target.value }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setStatus({ loading: true, error: "", message: "" });
    try {
      const message = await register(form);
      setStatus({ loading: false, error: "", message });
    } catch (err) {
      setStatus({ loading: false, error: getErrorMessage(err), message: "" });
    }
  }

  return (
    <div className="auth-card">
      <h1>Create an account</h1>

      {status.message ? (
        <p className="status-message success">{status.message}</p>
      ) : (
        <form onSubmit={handleSubmit}>
          <label htmlFor="name">Name</label>
          <input id="name" name="name" value={form.name} onChange={handleChange} required autoComplete="name" />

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
            autoComplete="new-password"
            minLength={8}
          />
          <p className="hint">At least 8 characters, with an uppercase letter, a lowercase letter, and a number.</p>

          {status.error && <p className="status-message error">{status.error}</p>}

          <button type="submit" disabled={status.loading}>
            {status.loading ? "Creating account…" : "Create account"}
          </button>
        </form>
      )}

      <p className="auth-switch">
        Already have an account? <Link to="/login">Log in</Link>
      </p>
    </div>
  );
}
