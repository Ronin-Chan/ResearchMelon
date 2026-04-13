"use client";

import { useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";

import { clearAuthSession, loadAuthSession } from "@/lib/auth";

export function useRequireAuth(redirectTo = "/login") {
  const router = useRouter();
  const session = useMemo(() => loadAuthSession(), []);

  useEffect(() => {
    if (!session) router.replace(redirectTo);
  }, [redirectTo, router, session]);

  return { session, ready: true };
}

export function logoutAndRedirect(router: ReturnType<typeof useRouter>, redirectTo = "/login") {
  clearAuthSession();
  router.replace(redirectTo);
}
