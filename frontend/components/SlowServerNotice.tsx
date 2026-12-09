"use client";

import {
  createContext, useCallback, useContext, useEffect, useId, useRef, useState,
  type ReactNode,
} from "react";
import { useReducedMotion } from "framer-motion";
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

const SlowServerContext = createContext<(id: string, status: WaitStatus) => void>(() => {});

export function useSlowServerStatus(active: boolean, attempt: string | number) {
  const id = useId();
  const report = useContext(SlowServerContext);

  useEffect(() => {
    if (!active) return;
    const show = window.setTimeout(() => {
      report(id, { excuse: excuses[Math.floor(Math.random() * excuses.length)] });
    }, 6_000);
    const update = window.setTimeout(() => report(id, "still-loading"), 15_000);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(update);
      report(id, null);
    };
  }, [active, attempt, id, report]);
}

export function SlowServerProvider({ children }: { children: ReactNode }) {
  const [waiting, setWaiting] = useState(() => new Map<string, NonNullable<WaitStatus>>());
  const report = useCallback((id: string, status: WaitStatus) => {
    setWaiting((current) => {
      if (!status && !current.has(id)) return current;
      const next = new Map(current);
      if (status) next.set(id, status);
      else next.delete(id);
      return next;
    });
  }, []);

  return (
    <SlowServerContext.Provider value={report}>
      {children}
      <SlowServerOverlay status={waiting.values().next().value ?? null} />
    </SlowServerContext.Provider>
  );
}

function SlowServerOverlay({ status }: { status: WaitStatus }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const reducedMotion = useReducedMotion();
  const [lastStatus, setLastStatus] = useState<WaitStatus>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (status) {
      setLastStatus(status);
      if (!dialog.open) dialog.showModal();
      return;
    }
    if (!dialog.open) return;
    if (reducedMotion || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      dialog.close();
      return;
    }
    const close = window.setTimeout(() => dialog.close(), 150);
    return () => window.clearTimeout(close);
  }, [status, reducedMotion]);

  const message = status ?? lastStatus;

  return (
    <dialog
      ref={dialogRef}
      className="slow-server-overlay"
      data-visible={Boolean(status)}
      aria-label="Loading pickME"
      onCancel={(event) => event.preventDefault()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="slow-server-card" role="status">
        <Spinner className="size-8" />
        {message === "still-loading" ? (
          <p>Still loading…</p>
        ) : message ? (
          <>
            <p>{message.excuse}</p>
            <p>Give us about 15 seconds to get started.</p>
          </>
        ) : null}
      </div>
    </dialog>
  );
}
