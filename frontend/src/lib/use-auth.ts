"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";

import { AUTH_STORAGE_KEY } from "@/lib/auth-constants";
import {
  type AuthSession,
  clearAuthSession,
  subscribeAuthChange,
} from "@/lib/auth";

const getHydratedSnapshot = () => true;
const getServerHydratedSnapshot = () => false;
const getServerSessionRawSnapshot = () => "";
const getClientSessionRawSnapshot = () => {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(AUTH_STORAGE_KEY) ?? "";
};

function parseSession(raw: string): AuthSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (!parsed.accessToken || !parsed.user?.id || !parsed.user?.email)
      return null;
    return {
      accessToken: parsed.accessToken,
      user: {
        id: parsed.user.id,
        email: parsed.user.email,
      },
    };
  } catch {
    return null;
  }
}

export function useRequireAuth(redirectTo = "/login") {
  const router = useRouter();
  const ready = useSyncExternalStore(
    subscribeAuthChange,
    getHydratedSnapshot,
    getServerHydratedSnapshot,
  );
  const sessionRaw = useSyncExternalStore(
    subscribeAuthChange,
    getClientSessionRawSnapshot,
    getServerSessionRawSnapshot,
  );
  const session = useMemo(() => parseSession(sessionRaw), [sessionRaw]);

  useEffect(() => {
    if (!ready) return;
    if (!session) router.replace(redirectTo);
  }, [ready, redirectTo, router, session]);

  return { session, ready };
}

export function logoutAndRedirect(
  router: ReturnType<typeof useRouter>,
  redirectTo = "/login",
) {
  clearAuthSession();
  router.replace(redirectTo);
}
