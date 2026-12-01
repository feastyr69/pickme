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
      className="pointer-events-none fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] right-3 z-[100] flex w-[min(18rem,calc(100vw-1.5rem))] flex-col items-end gap-2 sm:bottom-6 sm:right-6 sm:w-80"
      aria-label="Notifications"
    >
      <AnimatePresence initial={false}>
        {notifications.map((item, index) => (
          <motion.div
            key={item.id}
            layout
            className="relative w-full"
            style={{ zIndex: index + 1 }}
            initial={reduceMotion ? false : { opacity: 0, x: 54, y: 10, scale: 0.94 }}
            animate={reduceMotion
              ? { opacity: 1, x: 0, y: 0, scale: 1 }
              : { opacity: 1, x: [54, -10, 0], y: [10, -9, 0], scale: [0.94, 1.025, 1] }}
            exit={reduceMotion ? undefined : { opacity: 0, x: 24, y: -5, scale: 0.97 }}
            transition={reduceMotion ? { duration: 0 } : {
              opacity: { duration: 0.16 },
              x: { type: "tween", duration: 0.48, times: [0, 0.72, 1], ease: [0.22, 0.8, 0.2, 1] },
              y: { type: "tween", duration: 0.48, times: [0, 0.58, 1], ease: [0.22, 0.8, 0.2, 1] },
              scale: { type: "tween", duration: 0.48, times: [0, 0.68, 1], ease: [0.22, 0.8, 0.2, 1] },
              layout: { type: "spring", stiffness: 560, damping: 32, mass: 0.8 },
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
              className="pointer-events-auto w-full rounded-xl px-3 py-2 text-[13px] leading-5 text-neutral-900 shadow-[0_8px_28px_rgb(0_0_0/0.14),inset_0_1px_0_rgb(255_255_255/0.58)]"
            >
              <span
                className={`size-1.5 shrink-0 rounded-full ${item.kind === "error" ? "bg-red-500" : item.kind === "success" ? "bg-emerald-500" : "bg-neutral-500 dark:bg-neutral-300"}`}
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1 break-words">{item.message}</span>
              {item.kind !== "info" && (
                <button
                  type="button"
                  className="grid size-8 shrink-0 appearance-none place-items-center border-0 bg-transparent p-0 text-base leading-none text-neutral-500 shadow-none outline-none transition-transform hover:scale-110 hover:text-neutral-900 focus-visible:scale-110 focus-visible:text-neutral-900 focus-visible:outline-none"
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
  const adding = summary.uploading > 0 || summary.queued > 0;
  const organizing = summary.processing > 0;
  if (adding && organizing) return "Adding and organizing photos…";
  if (summary.uploading > 0) return "Adding photos…";
  if (summary.queued > 0) return "Photos waiting to be added…";
  return "Finding people in photos…";
}
