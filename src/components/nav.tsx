"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { GarminStatus } from "./garmin-status";

const SCREENS = [["/", "Chat"], ["/dashboard", "Dashboard"], ["/calendar", "Calendar"]];

export function Nav() {
  const path = usePathname();
  return (
    <header className="gutter sticky top-0 z-20 flex flex-wrap items-center gap-x-4 bg-paper py-2 sm:h-16 sm:py-0">
      <nav aria-label="Main" className="flex gap-1">
        {SCREENS.map(([href, name]) => (
          <Link key={href} href={href} aria-current={path === href ? "page" : undefined} className="flex min-h-11 items-center rounded-block px-3.5 font-bold hover:bg-tile aria-[current=page]:bg-ink aria-[current=page]:text-white sm:px-4.5">
            {name}
          </Link>
        ))}
      </nav>
      <GarminStatus />
    </header>
  );
}
