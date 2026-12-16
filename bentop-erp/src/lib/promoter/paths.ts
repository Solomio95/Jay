/** Where a promoter lands after sign-in or when they open an office page. */
export const PROMOTER_HOME = "/promoter/sales/new";

/**
 * The only pages a promoter may open. Office pages (the home dashboard, inventory,
 * sales, consignment, settings, promoter reports) show company-wide figures.
 */
export function promoterMayOpen(pathname: string) {
  if (pathname === "/promoter/reports" || pathname.startsWith("/promoter/reports/")) return false;
  return (
    pathname.startsWith("/promoter/") ||
    pathname === "/profile" ||
    pathname.startsWith("/profile/") ||
    pathname.startsWith("/oauth/")
  );
}

/**
 * The only ERP data a promoter's own pages need. Office APIs (orders, customers,
 * suppliers, purchase orders, stock movements…) answer any signed-in person, so
 * promoters are stopped here, centrally, rather than route by route.
 */
export function promoterMayCallApi(pathname: string, method: string) {
  if (pathname.startsWith("/api/v1/promoter/")) return true;
  if (pathname === "/api/v1/profile" || pathname.startsWith("/api/v1/profile/")) return true;
  if (pathname === "/api/v1/assistant/chat") return true;
  // The promoter Transfers page lists transfers; that route already limits promoters to their counters.
  if (pathname === "/api/v1/transfers" && method === "GET") return true;
  return false;
}
