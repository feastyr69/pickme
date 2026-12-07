"use client";

import { useId, useRef } from "react";
import { AnimatePresence } from "framer-motion";
import AnimatedPopupDialog from "./AnimatedPopupDialog";
import { createPortal } from "react-dom";

export type ConfirmationAction = {
  title: string;
  description: string;
  label: string;
  run: () => Promise<void>;
};

type Props = {
  action: ConfirmationAction | null;
  onDismiss: () => void;
  fallbackFocus: () => HTMLElement | null;
};

export default function ActionConfirmation({ action, onDismiss, fallbackFocus }: Props) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {action && (
        <AnimatedPopupDialog
          initialFocus={() => cancelRef.current}
          fallbackFocus={fallbackFocus}
          onDismiss={onDismiss}
          className="face-cluster-confirm-dialog action-confirmation"
          role="alertdialog"
          aria-labelledby={titleId}
          aria-describedby={descriptionId}
        >
          <h2 id={titleId}>{action.title}</h2>
          <p id={descriptionId}>{action.description}</p>
          <div className="face-cluster-confirm-actions">
            <button
              ref={cancelRef}
              type="button"
              className="face-cluster-confirm-cancel"
              onClick={onDismiss}
            >
              Cancel
            </button>
            <button
              type="button"
              className="face-cluster-confirm-submit is-destructive"
              onClick={(event) => {
                event.currentTarget.disabled = true;
                onDismiss();
                void action.run();
              }}
            >
              {action.label}
            </button>
          </div>
        </AnimatedPopupDialog>
      )}
    </AnimatePresence>,
    document.body,
  );
}
