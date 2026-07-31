import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import getErrorMessage from "../api/getErrorMessage";

export default function VerifyEmail() {
  const { token } = useParams();
  const { verifyEmail } = useAuth();
  const [status, setStatus] = useState({ loading: true, error: "", message: "" });
  // The token is single-use server-side, so React 18 StrictMode's dev-only
  // double-invoke of mount effects must not fire this request twice for the
  // same token - the second call would hit an already-consumed token and
  // report a false error. Keyed by token (rather than a plain boolean) so a
  // genuinely new token - e.g. this component instance reused for a second
  // link - still triggers a fresh verification.
  const attemptedForToken = useRef(null);

  useEffect(() => {
    if (attemptedForToken.current === token) return;
    attemptedForToken.current = token;

    (async () => {
      try {
        const message = await verifyEmail(token);
        setStatus({ loading: false, error: "", message });
      } catch (err) {
        setStatus({ loading: false, error: getErrorMessage(err), message: "" });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return (
    <div className="auth-card">
      <h1>Email verification</h1>
      {status.loading && <p className="status-message">Verifying your email…</p>}
      {status.message && (
        <>
          <p className="status-message success">{status.message}</p>
          <p className="auth-switch">
            <Link to="/login">Continue to log in</Link>
          </p>
        </>
      )}
      {status.error && <p className="status-message error">{status.error}</p>}
    </div>
  );
}
