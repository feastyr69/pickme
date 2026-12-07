"use client";

import { motion, useIsPresent, useReducedMotion, type HTMLMotionProps } from "framer-motion";
import { useLayoutEffect, useRef } from "react";

type Props = HTMLMotionProps<"dialog"> & {
  initialFocus: () => HTMLElement | null;
  fallbackFocus: () => HTMLElement | null;
  onDismiss: () => void;
};

export default function AnimatedPopupDialog({
  initialFocus,
  fallbackFocus,
  onDismiss,
  className,
  ...props
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const focusHandlers = useRef({ initialFocus, fallbackFocus });
  const present = useIsPresent();
  const reducedMotion = useReducedMotion();

  useLayoutEffect(() => {
    focusHandlers.current = { initialFocus, fallbackFocus };
  }, [initialFocus, fallbackFocus]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previous = document.activeElement;
    dialog.showModal();
    focusHandlers.current.initialFocus()?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      const target =
        previous instanceof HTMLElement && previous.isConnected && !previous.matches(":disabled")
          ? previous
          : focusHandlers.current.fallbackFocus();
      target?.focus({ preventScroll: true });
    };
  }, []);

  return (
    <motion.dialog
      {...props}
      ref={dialogRef}
      className={`${className} animated-popup-dialog`}
      data-exiting={!present || undefined}
      inert={!present}
      initial={reducedMotion ? false : { opacity: 0, y: 8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: reducedMotion ? 0 : 4, scale: reducedMotion ? 1 : 0.99 }}
      transition={{ duration: reducedMotion ? 0 : present ? 0.2 : 0.14, ease: [0.22, 1, 0.36, 1] }}
      onCancel={(event) => {
        event.preventDefault();
        if (present) onDismiss();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    />
  );
}
