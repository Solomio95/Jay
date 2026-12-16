"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ClipboardCheck } from "lucide-react";

/** Reminds a promoter that an admin asked for a stock count, on every page but the count page itself. */
export function CountBanner({ locations, dueDate }: { locations: string[]; dueDate: string | null }) {
  const pathname = usePathname();
  if (pathname.startsWith("/promoter/count")) return null;
  return (
    <Link
      href="/promoter/count"
      className="mb-4 flex items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
    >
      <ClipboardCheck className="h-5 w-5 shrink-0" />
      <span className="flex-1">
        <strong>Stock count needed</strong> at {locations.join(", ")}
        {dueDate ? ` · send by ${new Date(dueDate).toLocaleDateString("en-MY", { day: "numeric", month: "short" })}` : ""}
      </span>
      <span className="font-medium underline">Start</span>
    </Link>
  );
}
