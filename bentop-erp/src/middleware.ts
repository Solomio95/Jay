import { auth } from "@/lib/auth";
import { NextResponse } from "next/server";

const publicPaths = ["/login"];

export default auth((req) => {
  const { pathname } = req.nextUrl;

  const isPublicPath = publicPaths.some((path) => pathname.startsWith(path));

  if (isPublicPath) {
    return NextResponse.next();
  }

  if (!req.auth) {
    const loginUrl = new URL("/login", req.nextUrl.origin);
    // Keep the query string: the AI app sign-in page (/oauth/authorize) needs it after login.
    loginUrl.searchParams.set("callbackUrl", `${pathname}${req.nextUrl.search}`);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
});

export const config = {
  matcher: ["/((?!api|\\.well-known|_next/static|_next/image|favicon.ico|manifest.json|sw.js).*)"],
};
