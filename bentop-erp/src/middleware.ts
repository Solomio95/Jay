import { auth } from "@/lib/auth";
import { NextResponse } from "next/server";
import { PROMOTER_HOME, promoterMayCallApi, promoterMayOpen } from "@/lib/promoter/paths";

const publicPaths = ["/login"];

export default auth((req) => {
  const { pathname } = req.nextUrl;

  // ERP data APIs check sign-in themselves; here we only keep promoters to their own data.
  if (pathname.startsWith("/api/")) {
    const role = (req.auth?.user as { role?: string } | undefined)?.role;
    if (role === "PROMOTER" && !promoterMayCallApi(pathname, req.method)) {
      return Response.json({ error: { code: "FORBIDDEN", message: "Promoters can't use this" } }, { status: 403 });
    }
    return NextResponse.next();
  }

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

  const role = (req.auth.user as { role?: string } | undefined)?.role;
  if (role === "PROMOTER" && !promoterMayOpen(pathname)) {
    return NextResponse.redirect(new URL(PROMOTER_HOME, req.nextUrl.origin));
  }

  return NextResponse.next();
});

export const config = {
  matcher: ["/api/v1/:path*", "/((?!api|\\.well-known|_next/static|_next/image|favicon.ico|icons/|manifest.json|sw.js).*)"],
};
