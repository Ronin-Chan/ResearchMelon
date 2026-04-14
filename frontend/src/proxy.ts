import { NextRequest, NextResponse } from "next/server";

import { AUTH_COOKIE_KEY } from "./lib/auth-constants";

const PROTECTED_PREFIXES = ["/dashboard", "/research", "/history", "/settings"];
const AUTH_PAGES = new Set(["/login", "/register"]);

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const token = request.cookies.get(AUTH_COOKIE_KEY)?.value;
  const isAuthenticated = Boolean(token);

  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
  const isAuthPage = AUTH_PAGES.has(pathname);

  if (isProtected && !isAuthenticated) {
    const redirectUrl = new URL("/login", request.url);
    redirectUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(redirectUrl);
  }

  if (isAuthPage && isAuthenticated) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/research/:path*",
    "/history/:path*",
    "/settings/:path*",
    "/login",
    "/register",
  ],
};
