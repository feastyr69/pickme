"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { LiquidGlass } from "./ui/liquid-glass";
import type { ToastKind, UploadSummary } from "../lib/toast";

type ToastItem = { id: number; message: string; kind: ToastKind };
type UploadToast = { queued: number; uploading: number; processing: number } | null;

export default function ToastViewport() {
  const [items, setItems] = useState<ToastItem[]>([]);
  const [uploads, setUploads] = useState<UploadToast>(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    const timers = new Map<number, ReturnType<typeof setTimeout>>();
    const onToast = (event: Event) => {
      const detail = (event as CustomEvent<{ message: string; kind: ToastKind }>).detail;
      if (!detail?.message) return;
      const id = Date.now() + Math.random();
      setItems((current) => [...current.slice(-2), { id, ...detail }]);
      timers.set(id, setTimeout(() => {
        setItems((current) => current.filter((item) => item.id !== id));
        timers.delete(id);
      }, 5000));
    };
    const onUploads = (event: Event) => setUploads((event as CustomEvent<UploadSummary | null>).detail);
    window.addEventListener("pickme:toast", onToast);
    window.addEventListener("pickme:upload-summary", onUploads);
    return () => {
      window.removeEventListener("pickme:toast", onToast);
      window.removeEventListener("pickme:upload-summary", onUploads);
      timers.forEach(clearTimeout);
    };
  }, []);

  const uploadCount = uploads ? uploads.queued + uploads.uploading + uploads.processing : 0;
  const notifications = [
    ...(uploadCount ? [{ id: "upload-summary", message: uploadMessage(uploads!), kind: "info" as const }] : []),
    ...items.map((item) => ({ ...item, kind: item.kind as "success" | "error" })),
  ];

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-[100] flex flex-col items-center px-4 sm:inset-x-auto sm:bottom-6 sm:right-6 sm:items-end sm:px-0"
      aria-label="Notifications"
    >
      <AnimatePresence initial={false}>
        {notifications.map((item, index) => (
          <motion.div
            key={item.id}
            layout
            className="relative mx-auto w-full sm:mx-0 sm:w-auto"
            style={{ zIndex: index + 1, marginTop: index === 0 ? 0 : -24 }}
            initial={reduceMotion ? false : { opacity: 0, y: 24, scale: 0.9, rotateX: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? undefined : { opacity: 0, y: 18, scale: 0.94 }}
            transition={reduceMotion ? { duration: 0 } : {
              type: "spring",
              stiffness: 560,
              damping: 23,
              mass: 0.72,
              bounce: 0.42,
            }}
          >
            <LiquidGlass
              radius={999}
              scale={111}
              aberration={16.5}
              bevelDepth={50}
              frost={2.8}
              tint={0.12}
              contentClassName="relative z-[1] flex w-full items-center gap-2.5"
              role={item.kind === "error" ? "alert" : "status"}
              aria-live={item.kind === "error" ? "assertive" : "polite"}
              className="pointer-events-auto w-full max-w-[min(20rem,calc(100vw-2rem))] rounded-xl px-3.5 py-2.5 text-[13px] leading-5 text-neutral-900 shadow-[0_8px_28px_rgb(0_0_0/0.14),inset_0_1px_0_rgb(255_255_255/0.58)]"
            >
              <span
                className={`size-1.5 shrink-0 rounded-full ${item.kind === "error" ? "bg-red-500" : item.kind === "success" ? "bg-emerald-500" : "bg-neutral-500 dark:bg-neutral-300"}`}
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1 break-words">{item.message}</span>
              {item.kind !== "info" && (
                <button
                  type="button"
                  className="-mr-1 grid size-9 shrink-0 place-items-center rounded-full text-base leading-none text-neutral-500 hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-offset-2 dark:hover:bg-black/5"
                  aria-label="Dismiss notification"
                  onClick={() => setItems((current) => current.filter((toast) => toast.id !== item.id))}
                >×</button>
              )}
            </LiquidGlass>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

function uploadMessage(summary: NonNullable<UploadToast>) {
  const parts = [
    summary.uploading ? `${summary.uploading} uploading` : "",
    summary.processing ? `${summary.processing} processing` : "",
    summary.queued ? `${summary.queued} queued` : "",
  ].filter(Boolean);
  return `Photos · ${parts.join(" · ")}`;
}
