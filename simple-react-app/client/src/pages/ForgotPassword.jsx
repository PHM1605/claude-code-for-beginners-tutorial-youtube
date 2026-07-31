import { useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import getErrorMessage from "../api/getErrorMessage";

export default function ForgotPassword() {
  const { forgotPassword } = useAuth();
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState({ loading: false, error: "", message: "" });

  async function handleSubmit(e) {
    e.preventDefault();
    setStatus({ loading: true, error: "", message: "" });
    try {
      const message = await forgotPassword(email);
      setStatus({ loading: false, error: "", message });
    } catch (err) {
      setStatus({ loading: false, error: getErrorMessage(err), message: "" });
    }
  }

  return (
    <div className="auth-card">
      <h1>Forgot password</h1>

      {status.message ? (
        <p className="status-message success">{status.message}</p>
      ) : (
        <form onSubmit={handleSubmit}>
          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="email"
          />

          {status.error && <p className="status-message error">{status.error}</p>}

          <button type="submit" disabled={status.loading}>
            {status.loading ? "Sending…" : "Send reset link"}
          </button>
        </form>
      )}

      <p className="auth-switch">
        <Link to="/login">Back to log in</Link>
      </p>
    </div>
  );
}
