"use client";

import { useEffect, useRef } from "react";
import type { Evidence } from "@/lib/picture";

/** The numbers behind a highlighted word: beside the conversation, or a sheet over it on a phone. */
export function EvidencePanel({ evidence, sheet, onClose }: { evidence: Evidence; sheet: boolean; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!sheet || matchMedia("(min-width: 64rem)").matches) return;
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    addEventListener("keydown", escape);
    return () => {
      removeEventListener("keydown", escape);
      before?.focus();
    };
  }, [sheet, onClose]);

  const { title, value, text, bars, list } = evidence;
  return (
    <aside
      aria-label="The numbers"
      className={`dark-face z-30 flex-col bg-accent text-white max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:max-h-[78dvh] max-lg:shadow-[0_-12px_40px_rgb(16_17_19/0.35)] lg:sticky lg:top-16 lg:flex lg:h-[calc(100dvh-4rem)] ${sheet ? "flex" : "max-lg:hidden"}`}
    >
      <div className="gutter flex flex-1 flex-col overflow-y-auto overscroll-contain py-7">
        <div className="flex items-start justify-between gap-4">
          <h2 className="text-lg font-bold">{title}</h2>
          <button ref={close} type="button" onClick={onClose} className="-mt-2.5 min-h-11 px-2 font-bold underline underline-offset-4 lg:hidden">Close</button>
        </div>
        <p className="big mt-3 text-[clamp(68px,9vw,132px)]">{value}</p>
        <p className="mt-4 max-w-[30em] text-lg whitespace-pre-line">{text}</p>
        {list.length > 0 && <ul className="mt-5">{list.map((item) => <li key={item} className="border-t border-white/35 py-2">{item}</li>)}</ul>}
        {bars.length > 0 && (
          <ul className="mt-auto flex h-64 shrink-0 gap-1.5 pt-8">
            {bars.map((b, i) => (
              <li key={i} title={`${b.label} ${b.text}`.trim()} className="flex min-w-0 flex-1 flex-col text-center text-[15px] font-bold">
                <span className="sr-only">{b.label}: {b.text}</span>
                <span aria-hidden className="flex flex-1 items-end">
                  <span className={`block w-full origin-bottom rounded-t-[3px] motion-safe:animate-[rise_.6s_cubic-bezier(.16,1,.3,1)_both] ${b.hot ? "bg-white" : "bg-white/40"}`} style={{ height: b.share === null ? 0 : `max(3px, ${b.share * 100}%)`, animationDelay: `${i * 35}ms` }} />
                </span>
                <span aria-hidden className="h-6 pt-1 whitespace-nowrap">{b.label}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
