"use client";

import {
  type CSSProperties,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import AnimatedPopupDialog from "./AnimatedPopupDialog";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { getFaceBlobClipPath } from "../lib/faceBlob";
import { Skeleton } from "./Loading";

const storageKey = "pickme:face-group-guide";
let dismissedInPage = false;
const exampleTransition = {
  duration: 1.1,
  times: [0, 0.35, 1],
  repeat: Infinity,
  repeatDelay: 1.2,
};
const firstBlobStyle = {
  "--face-blob-clip": getFaceBlobClipPath("example-face-1"),
} as CSSProperties;
const secondBlobStyle = {
  "--face-blob-clip": getFaceBlobClipPath("example-face-2"),
} as CSSProperties;

type FaceGroupGuideProps = {
  canOpen: boolean;
  returnFocusRef: RefObject<HTMLElement | null>;
  fallbackFocusRef: RefObject<HTMLElement | null>;
};

export default function FaceGroupGuide({
  canOpen,
  returnFocusRef,
  fallbackFocusRef,
}: FaceGroupGuideProps) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(1);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const reduceMotion = useReducedMotion();
  const transition = reduceMotion ? { duration: 0 } : exampleTransition;
  const eligibility = step === 1;
  const merge = step === 2;
  const lastTip = step === 3;

  useEffect(() => {
    if (!canOpen || dismissedInPage) return;
    try {
      const storage = window.localStorage;
      if (storage.getItem(storageKey) === "dismissed") return;
      for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index);
        if (key?.startsWith(`${storageKey}:[`) && storage.getItem(key) === "dismissed") {
          dismissedInPage = true;
          storage.setItem(storageKey, "dismissed");
          return;
        }
      }
    } catch {
      // The in-memory dismissal also works when storage is unavailable.
    }
    if (dismissedInPage) return;
    setOpen(true);
  }, [canOpen]);

  useLayoutEffect(() => {
    if (open) titleRef.current?.focus({ preventScroll: true });
  }, [open, step]);

  function dismiss() {
    dismissedInPage = true;
    try {
      window.localStorage.setItem(storageKey, "dismissed");
    } catch {
      // The in-memory dismissal covers subsequent visits during this page session.
    }
    setOpen(false);
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <AnimatedPopupDialog
          initialFocus={() => titleRef.current}
          fallbackFocus={() => returnFocusRef.current ?? fallbackFocusRef.current}
          onDismiss={dismiss}
          className="face-cluster-confirm-dialog face-group-guide"
          aria-labelledby="face-guide-title"
          aria-describedby="face-guide-description"
        >
          <p className="face-cluster-confirm-eyebrow">Tip {step} of 3</p>
          <h2 id="face-guide-title" ref={titleRef} tabIndex={-1}>
            {eligibility ? "Important: How faces are found" : merge ? "Merge duplicate face groups" : "Remove unwanted face groups"}
          </h2>
          <div key={step} className={eligibility ? "face-group-guide-preview is-eligibility" : "face-group-guide-preview"} aria-hidden="true">
            {eligibility ? (
              <>
                {[1, 2].map((photoCount) => (
                  <div
                    key={photoCount}
                    className="face-group-guide-example"
                    style={firstBlobStyle}
                  >
                    <div className="face-group-guide-example-photos">
                      <Skeleton className="face-group-guide-blob" />
                      {photoCount === 2 && (
                        <motion.div
                          initial={{ opacity: reduceMotion ? 1 : 0 }}
                          animate={reduceMotion ? { opacity: 1 } : { opacity: [0, 0, 1] }}
                          transition={transition}
                        >
                          <Skeleton className="face-group-guide-blob" />
                        </motion.div>
                      )}
                    </div>
                    <span>{photoCount === 1 ? "1 photo · Hidden" : "2 photos · Shown"}</span>
                  </div>
                ))}
              </>
            ) : merge ? (
              <>
                <motion.div
                  className="face-group-guide-tile"
                  style={firstBlobStyle}
                  initial={{ x: reduceMotion ? 0 : -43 }}
                  animate={reduceMotion ? { x: 0 } : { x: [-43, -43, 0] }}
                  transition={transition}
                >
                  <Skeleton className="face-group-guide-blob" />
                </motion.div>
                <motion.div
                  className="face-group-guide-tile"
                  style={secondBlobStyle}
                  initial={{ x: reduceMotion ? 0 : 43, opacity: reduceMotion ? 0 : 1 }}
                  animate={
                    reduceMotion ? { x: 0, opacity: 0 } : { x: [43, 43, 0], opacity: [1, 1, 0] }
                  }
                  transition={transition}
                >
                  <Skeleton className="face-group-guide-blob" />
                </motion.div>
                <motion.span
                  className="face-group-guide-caption"
                  initial={{ opacity: reduceMotion ? 1 : 0 }}
                  animate={reduceMotion ? { opacity: 1 } : { opacity: [0, 0, 1] }}
                  transition={transition}
                >
                  One face group
                </motion.span>
              </>
            ) : (
              <>
                <motion.div
                  className="face-group-guide-tile is-removed"
                  style={secondBlobStyle}
                  initial={{ opacity: reduceMotion ? 0 : 1, scale: 1 }}
                  animate={
                    reduceMotion ? { opacity: 0 } : { opacity: [1, 1, 0], scale: [1, 1, 0.75] }
                  }
                  transition={transition}
                >
                  <Skeleton className="face-group-guide-blob" />
                </motion.div>
                <div className="face-group-guide-tile is-photos">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
                    <rect x="3" y="4" width="18" height="16" rx="2" />
                    <path d="m4 17 5-5 3 3 3-4 5 6" strokeLinejoin="round" />
                  </svg>
                  <span className="face-group-guide-caption">All Photos</span>
                </div>
              </>
            )}
          </div>
          <p id="face-guide-description">
            {eligibility ? (
              <>
                A face group appears only when AI finds the same person in at least two different
                photos. This helps filter out people who appear only once, such as someone in the
                background of a crowd. <strong>AI can make mistakes.</strong> It may miss someone or
                group different people together.
              </>
            ) : merge
              ? "Open the face-selection menu, select two or more groups for the same person, then choose Merge to combine them."
              : "Select one or more unwanted face groups and choose Remove in the face-selection menu. This permanently removes their face data. Their photos stay in All Photos."}
          </p>
          <div className="face-cluster-confirm-actions face-group-guide-actions">
            <button
              className="face-cluster-confirm-cancel face-group-guide-skip"
              type="button"
              onClick={dismiss}
            >
              Skip
            </button>
            {!eligibility && (
              <button
                className="face-cluster-confirm-cancel"
                type="button"
                onClick={() => setStep(step - 1)}
              >
                Back
              </button>
            )}
            <button
              className="face-cluster-confirm-submit"
              type="button"
              onClick={lastTip ? dismiss : () => setStep(step + 1)}
            >
              {lastTip ? "Done" : "Next"}
            </button>
          </div>
        </AnimatedPopupDialog>
      )}
    </AnimatePresence>,
    document.body,
  );
}
