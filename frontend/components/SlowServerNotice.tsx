"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Spinner } from "./Loading";

const excuses = [
  "We hit snooze one too many times.",
  "We’re still looking for our keys.",
  "Somebody forgot to set the alarm.",
  "We’re tying our shoelaces.",
  "We took a wrong turn in the hallway.",
  "We’re waiting for the kettle to boil.",
  "We came back for our jacket.",
  "We’re looking for our other sock.",
  "We got stuck behind a very slow duck.",
  "We’re halfway through a big yawn.",
];

type WaitStatus = { excuse: string } | "still-loading" | null;

export function useSlowServerStatus(active: boolean, attempt: string | number): WaitStatus {
  const [wait, setWait] = useState<{ attempt: string | number; status: WaitStatus } | null>(null);

  useEffect(() => {
    if (!active) return;
    const show = window.setTimeout(() => {
      const excuse = excuses[Math.floor(Math.random() * excuses.length)];
      setWait({ attempt, status: { excuse } });
    }, 3_000);
    const update = window.setTimeout(() => {
      setWait({ attempt, status: "still-loading" });
    }, 15_000);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(update);
    };
  }, [active, attempt]);

  useEffect(() => {
    if (!active) setWait(null);
  }, [active]);

  return active && wait?.attempt === attempt ? wait.status : null;
}

export default function SlowServerNotice({
  status,
  children,
}: {
  status: WaitStatus;
  children: ReactNode;
}) {
  return (
    <div className="slow-server-region">
      <div className={status ? "slow-server-background" : undefined} aria-hidden={status ? true : undefined}>
        {children}
      </div>
      <div className={status ? "slow-server-overlay" : undefined} role="status">
        {status && (
          <div className="slow-server-card">
            <Spinner className="size-8" />
            {status === "still-loading" ? (
              <p>Still loading…</p>
            ) : (
              <>
                <p>{status.excuse}</p>
                <p>Give us about 15 seconds to get started.</p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
