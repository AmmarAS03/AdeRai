"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Tells the server which time zone the person is in, so "today" is right after a flight too. */
export function TimeZone({ known }: { known?: string }) {
  const router = useRouter();
  useEffect(() => {
    const zone = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone);
    if (zone === known) return;
    document.cookie = `tz=${zone}; path=/; max-age=31536000; samesite=lax`;
    router.refresh();
  }, [known, router]);
  return null;
}
