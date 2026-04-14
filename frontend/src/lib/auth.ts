import { AUTH_COOKIE_KEY, AUTH_STORAGE_KEY } from "@/lib/auth-constants";

export type AuthSession = {
  accessToken: string;
  user: {
    id: string;
    email: string;
  };
};

const EMPTY_SESSION: AuthSession | null = null;

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL ??
  process.env.VITE_API_BASE_URL ??
  "http://localhost:8000";

export function loadAuthSession(): AuthSession | null {
  if (typeof window === "undefined") return EMPTY_SESSION;
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return EMPTY_SESSION;
    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (!parsed.accessToken || !parsed.user?.id || !parsed.user?.email)
      return EMPTY_SESSION;
    return {
      accessToken: parsed.accessToken,
      user: {
        id: parsed.user.id,
        email: parsed.user.email,
      },
    };
  } catch {
    return EMPTY_SESSION;
  }
}

export function saveAuthSession(session: AuthSession): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${AUTH_COOKIE_KEY}=${encodeURIComponent(session.accessToken)}; Path=/; Max-Age=${60 * 60 * 24 * 7}; SameSite=Lax${secure}`;
}

export function clearAuthSession(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(AUTH_STORAGE_KEY);
  document.cookie = `${AUTH_COOKIE_KEY}=; Path=/; Max-Age=0; SameSite=Lax`;
}

export function authHeaders(): HeadersInit {
  const session = loadAuthSession();
  if (!session?.accessToken) return {};
  return { Authorization: `Bearer ${session.accessToken}` };
}
