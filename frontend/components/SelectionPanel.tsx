"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "framer-motion";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

export default function SelectionPanel({
  id,
  className,
  label,
  children,
  compact = false,
  onClose,
}: {
  id: string;
  className: string;
  label: string;
  children: ReactNode;
  compact?: boolean;
  onClose?: () => void;
}) {
  const present = useIsPresent();
  const filterId = useId();
  const reducedMotion = useReducedMotion();
  const panelRef = useRef<HTMLDivElement>(null);
  const [offscreen, setOffscreen] = useState(false);
  const hasBottomBar = Boolean(onClose);
  const showBottomBar = present && hasBottomBar && offscreen;

  useEffect(() => {
    const panel = panelRef.current;
    if (!hasBottomBar || !present || !panel) return;

    const observer = new IntersectionObserver(([entry]) => {
      setOffscreen(!entry.isIntersecting);
    });
    observer.observe(panel);
    return () => observer.disconnect();
  }, [hasBottomBar, present]);
  const collapsed = reducedMotion
    ? { opacity: 0 }
    : { opacity: 0, scaleX: 0.2, scaleY: 0.14, y: 40 };

  return (
    <>
      <motion.div ref={panelRef} id={id} className={className} role="group" aria-label={label} inert={!present || showBottomBar}>
        <svg className="selection-panel-filter" aria-hidden="true" focusable="false">
          <defs>
            <filter id={filterId} x="-35%" y="-35%" width="170%" height="185%">
              <feGaussianBlur in="SourceGraphic" stdDeviation="4" result="blur" />
              <feColorMatrix in="blur" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -7" result="goo" />
              <feComposite in="SourceGraphic" in2="goo" operator="atop" />
            </filter>
          </defs>
        </svg>
        <motion.div
          className="selection-panel-material"
          aria-hidden="true"
          initial={reducedMotion ? false : collapsed}
          animate={{ opacity: 1, scaleX: 1, scaleY: 1, y: 0 }}
          exit={collapsed}
          transition={reducedMotion ? { duration: 0 } : { type: "spring", stiffness: 380, damping: 28, mass: 0.75 }}
        >
          <div className="selection-panel-goo" style={reducedMotion ? undefined : { filter: `url(#${filterId})` }}>
            <span className="selection-panel-fill" />
            {!reducedMotion && (
              <motion.span
                className="selection-panel-neck"
                initial={{ scaleY: 1 }}
                animate={{ scaleY: 0 }}
                exit={{ scaleY: 1 }}
                transition={{ duration: 0.22 }}
              />
            )}
          </div>
        </motion.div>
        <motion.div
          className="selection-panel-content"
          initial={reducedMotion ? false : { opacity: 0, y: compact ? 0 : 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, transition: compact ? { duration: 0 } : undefined }}
          transition={{
            duration: reducedMotion || compact ? 0 : 0.15,
            delay: reducedMotion ? 0 : compact ? 0.22 : 0.06,
          }}
        >
          {children}
        </motion.div>
      </motion.div>
      {hasBottomBar && typeof document !== "undefined" && createPortal(
        <AnimatePresence>
          {showBottomBar && <SelectionBottomBar label={label} onClose={onClose}>{children}</SelectionBottomBar>}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}

function SelectionBottomBar({ label, onClose, children }: {
  label: string;
  onClose?: () => void;
  children: ReactNode;
}) {
  const present = useIsPresent();
  const reducedMotion = useReducedMotion();

  return (
    <motion.div
      className="selection-bottom-bar-position"
      inert={!present}
      initial={reducedMotion ? false : { y: "100%" }}
      animate={{ y: "0%" }}
      exit={reducedMotion ? { transition: { duration: 0 } } : {
        y: "100%",
        transition: { type: "spring", stiffness: 400, damping: 32, mass: 0.8 },
      }}
      transition={reducedMotion ? { duration: 0 } : {
        type: "spring", stiffness: 400, damping: 19, mass: 0.8,
      }}
    >
      <div
        className="selection-bottom-bar"
        role="group"
        aria-label={label}
        style={{ pointerEvents: present ? undefined : "none" }}
      >
        {children}
        <motion.button
          type="button"
          aria-label="Close selection"
          title="Close selection"
          onClick={onClose}
          whileTap={reducedMotion ? undefined : { scale: 0.9 }}
          transition={{ type: "spring", stiffness: 500, damping: 26 }}
        >
          <X aria-hidden="true" />
        </motion.button>
      </div>
    </motion.div>
  );
}
