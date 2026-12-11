/**
 * Self-contained JWT authentication context backed by localStorage and /api/auth.
 */
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { getAuthMe, loginUser, registerUser } from '../api';

const TOKEN_STORAGE_KEY = 'interview_prep_auth_token';
const USER_STORAGE_KEY = 'interview_prep_auth_user';

const AuthContext = createContext(null);

function normalizeUser(rawUser) {
  if (!rawUser) return null;
  const firstName = rawUser.name ? rawUser.name.split(' ')[0] : rawUser.email?.split('@')[0] || 'Candidate';
  return {
    ...rawUser,
    firstName,
  };
}

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_STORAGE_KEY) || null);
  const [user, setUser] = useState(() => {
    try {
      const saved = localStorage.getItem(USER_STORAGE_KEY);
      return saved ? normalizeUser(JSON.parse(saved)) : null;
    } catch {
      return null;
    }
  });
  const [isLoaded, setIsLoaded] = useState(false);

  const persistAuth = useCallback((nextToken, nextUser) => {
    const normalized = normalizeUser(nextUser);
    setToken(nextToken);
    setUser(normalized);
    if (nextToken && normalized) {
      localStorage.setItem(TOKEN_STORAGE_KEY, nextToken);
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(normalized));
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      localStorage.removeItem(USER_STORAGE_KEY);
    }
  }, []);

  const signOut = useCallback(() => {
    persistAuth(null, null);
  }, [persistAuth]);

  useEffect(() => {
    let active = true;

    async function validateStoredSession() {
      const storedToken = localStorage.getItem(TOKEN_STORAGE_KEY);
      if (!storedToken) {
        if (active) setIsLoaded(true);
        return;
      }

      try {
        const me = await getAuthMe(storedToken);
        if (active) {
          persistAuth(storedToken, me);
        }
      } catch {
        if (active) {
          persistAuth(null, null);
        }
      } finally {
        if (active) setIsLoaded(true);
      }
    }

    validateStoredSession();
    return () => {
      active = false;
    };
  }, [persistAuth]);

  const login = useCallback(async (email, password) => {
    const data = await loginUser(email, password);
    persistAuth(data.access_token, data.user);
    return data.user;
  }, [persistAuth]);

  const register = useCallback(async (email, password, name) => {
    const data = await registerUser(email, password, name);
    persistAuth(data.access_token, data.user);
    return data.user;
  }, [persistAuth]);

  const getToken = useCallback(async () => {
    return token || localStorage.getItem(TOKEN_STORAGE_KEY) || null;
  }, [token]);

  const value = {
    isSignedIn: Boolean(token && user),
    isLoaded,
    userId: user?.id || null,
    user,
    getToken,
    login,
    register,
    signOut,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuthContext() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuthContext must be used inside an AuthProvider');
  }
  return ctx;
}
