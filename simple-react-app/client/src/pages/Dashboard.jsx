import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export default function Dashboard() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  async function handleLogout() {
    await logout();
    navigate("/login");
  }

  return (
    <div className="auth-card">
      <h1>Welcome, {user.name}</h1>
      <dl className="profile">
        <dt>Email</dt>
        <dd>{user.email}</dd>
        <dt>Status</dt>
        <dd>{user.isVerified ? "Verified" : "Not verified"}</dd>
      </dl>
      <button type="button" onClick={handleLogout}>
        Log out
      </button>
    </div>
  );
}
