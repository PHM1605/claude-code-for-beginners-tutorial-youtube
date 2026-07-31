import { Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export default function ProtectedRoute({ children }) {
  const { user, initializing } = useAuth();

  if (initializing) {
    return <p className="status-message">Loading…</p>;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return children;
}
