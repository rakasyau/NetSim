import NextAuth from "next-auth";
import { authConfig } from "@/lib/auth";

/* ---------------------------------------------------------
 * Proteksi route — proxy.ts (pengganti middleware di Next 16)
 * Route publik: /, /sandbox, /login, /register, /videos/*, /api/auth/*, /api/register
 * Route privat: /dashboard, /editor, /api/projects, /api/me, /api/ai/*
 * ------------------------------------------------------- */
export const { auth } = NextAuth(authConfig);

const PUBLIC_EXACT_PATHS = new Set([
  "/",
  "/sandbox",
  "/login",
  "/register",
  "/api/register",
  "/favicon.ico",
  "/icon.svg",
  "/robots.txt",
  "/sitemap.xml",
]);

function isPublicRoute(pathname: string): boolean {
  if (PUBLIC_EXACT_PATHS.has(pathname)) return true;
  if (pathname === "/api/auth" || pathname.startsWith("/api/auth/")) return true;
  if (pathname.startsWith("/videos/")) return true;
  if (pathname.startsWith("/_next/")) return true;
  return false;
}

export default auth((req) => {
  const isLoggedIn = !!req.auth;
  const { pathname, search } = req.nextUrl;

  const isPublicPath = isPublicRoute(pathname);

  // API privat → 401 JSON (kecuali endpoint publik)
  if (!isLoggedIn && pathname.startsWith("/api/") && !isPublicPath) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Halaman privat → redirect ke login dengan callbackUrl internal (pathname + search)
  if (!isLoggedIn && !isPublicPath) {
    const loginUrl = new URL("/login", req.nextUrl.origin);
    loginUrl.searchParams.set("callbackUrl", `${pathname}${search}`);
    return Response.redirect(loginUrl);
  }

  // User yang sudah login tidak boleh buka halaman auth
  if (isLoggedIn && (pathname === "/login" || pathname === "/register")) {
    return Response.redirect(new URL("/dashboard", req.nextUrl.origin));
  }

  return undefined;
});

export const config = {
  matcher: ["/((?!_next/static|_next/image|videos/|favicon\\.ico$|icon\\.svg$|robots\\.txt$|sitemap\\.xml$).*)"],
};
