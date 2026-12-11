import { useAuthContext } from '../contexts/AuthContext';

export default function UserMenu() {
  const { user, signOut } = useAuthContext();

  const label = user?.name || user?.email || 'Account';
  const initial = label.charAt(0).toUpperCase();

  return (
    <div className="user-menu-pill">
      <span className="user-menu-avatar" title={user?.email || label}>
        {initial}
      </span>
      <span className="user-menu-name">{user?.firstName || label}</span>
      <button type="button" className="btn btn-sm user-menu-signout" onClick={signOut}>
        Sign out
      </button>
    </div>
  );
}
