"use client";

import { useId, type ReactNode } from "react";
import { motion, useIsPresent, useReducedMotion } from "framer-motion";

export default function SelectionPanel({
  id,
  className,
  label,
  children,
  compact = false,
}: {
  id: string;
  className: string;
  label: string;
  children: ReactNode;
  compact?: boolean;
}) {
  const present = useIsPresent();
  const filterId = useId();
  const reducedMotion = useReducedMotion();
  const collapsed = reducedMotion
    ? { opacity: 0 }
    : { opacity: 0, scaleX: 0.2, scaleY: 0.14, y: 40 };

  return (
    <motion.div id={id} className={className} role="group" aria-label={label} inert={!present}>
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
  );
}
