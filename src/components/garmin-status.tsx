"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

type State = { connected?: boolean; busy?: boolean; synced?: boolean; error?: string; lastSyncedAt?: string };

async function requestSync(force: boolean): Promise<State> {
  try {
    const response = await fetch(`/api/sync${force ? "?force" : ""}`, { method: "POST" });
    return (await response.json()) as State;
  } catch {
    return { connected: true, error: "Garmin sync failed. Try again." };
  }
}

/** Syncs when the app opens (the server skips it if one ran recently) and on demand. */
export function GarminStatus() {
  const router = useRouter();
  const [state, setState] = useState<State>({ connected: true, busy: true });

  useEffect(() => {
    let active = true;
    void requestSync(false).then((next) => {
      if (!active) return;
      setState(next);
      if (next.synced) router.refresh(); // The page was rendered before the new data arrived.
    });
    return () => {
      active = false;
    };
  }, [router]);

  const sync = useCallback(async () => {
    setState((s) => ({ ...s, busy: true, error: undefined }));
    setState(await requestSync(true));
    router.refresh();
  }, [router]);

  if (!state.connected) return null;
  const time = state.lastSyncedAt && new Date(state.lastSyncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return (
    <div className="ml-auto flex items-center gap-1 text-sm max-sm:ml-3.5 max-sm:w-full">
      <p role="status" className={state.error ? "font-bold text-danger" : "text-muted"}>
        {state.busy ? "Syncing Garmin…" : (state.error ?? `Garmin synced at ${time}`)}
      </p>
      {!state.busy && (
        <button onClick={() => void sync()} className="min-h-11 px-2 font-bold underline underline-offset-4 hover:text-accent">
          Sync now
        </button>
      )}
    </div>
  );
}
