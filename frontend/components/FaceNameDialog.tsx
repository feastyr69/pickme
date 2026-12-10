"use client";

import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { createPortal } from "react-dom";
import AnimatedPopupDialog from "./AnimatedPopupDialog";
import { LoadingLabel } from "./Loading";

// Matches the server's limit, which counts characters rather than UTF-16 units.
export const maxFaceNameLength = 80;

// Mirrors the server: strings.TrimSpace trims Unicode White_Space, and
// unicode.IsControl rejects category Cc. Lone surrogates (Cs) are rejected too:
// they are not valid characters, and the server would not store them as typed.
const surroundingWhiteSpace = /^\p{White_Space}+|\p{White_Space}+$/gu;
const unsupportedCharacters = /[\p{Cc}\p{Cs}]/u;

function validateFaceName(raw: string): { name: string } | { error: string } {
  const name = raw.replace(surroundingWhiteSpace, "");
  if (!name) return { error: "Enter a name." };
  if (unsupportedCharacters.test(name)) {
    return { error: "Remove unsupported characters, such as tabs or line breaks." };
  }
  if (Array.from(name).length > maxFaceNameLength) {
    return { error: `Use ${maxFaceNameLength} characters or fewer.` };
  }
  return { name };
}

type Props = {
  open: boolean;
  currentName: string | null;
  busy: "save" | "clear" | null;
  error: string;
  onSave: (name: string) => void;
  onClear: () => void;
  onDismiss: () => void;
  fallbackFocus: () => HTMLElement | null;
};

export default function FaceNameDialog({ open, ...props }: Props) {
  if (typeof document === "undefined") return null;
  return createPortal(
    <AnimatePresence>{open && <FaceNameForm {...props} />}</AnimatePresence>,
    document.body,
  );
}

function FaceNameForm({
  currentName,
  busy,
  error,
  onSave,
  onClear,
  onDismiss,
  fallbackFocus,
}: Omit<Props, "open">) {
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const inputId = useId();
  const errorId = useId();
  const [draft, setDraft] = useState(currentName ?? "");
  const [validationError, setValidationError] = useState("");
  // Hide a server error once the user edits; show it again on the next attempt.
  const [serverErrorVisible, setServerErrorVisible] = useState(true);
  const shownError = validationError || (serverErrorVisible ? error : "");
  const wasBusy = useRef(false);

  // AnimatedPopupDialog focuses the input in a layout effect; select its text
  // afterwards so renaming can start by typing over the current name.
  useEffect(() => {
    inputRef.current?.select();
  }, []);

  // Inputs are disabled while a request runs, which drops focus. When a
  // request fails, return focus to the input so the name can be corrected.
  useEffect(() => {
    if (busy) {
      wasBusy.current = true;
      return;
    }
    if (wasBusy.current) {
      wasBusy.current = false;
      if (error) inputRef.current?.focus();
    }
  }, [busy, error]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const result = validateFaceName(draft);
    if ("error" in result) {
      setValidationError(result.error);
      inputRef.current?.focus();
      return;
    }
    if (result.name === currentName) {
      onDismiss();
      return;
    }
    setValidationError("");
    setServerErrorVisible(true);
    onSave(result.name);
  }

  function clear() {
    if (busy) return;
    setValidationError("");
    setServerErrorVisible(true);
    onClear();
  }

  return (
    <AnimatedPopupDialog
      initialFocus={() => inputRef.current}
      fallbackFocus={fallbackFocus}
      onDismiss={() => {
        if (!busy) onDismiss();
      }}
      className="face-cluster-confirm-dialog face-name-dialog"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      aria-busy={busy !== null}
    >
      <p className="face-cluster-confirm-eyebrow">
        {currentName ? "RENAME PERSON" : "NAME PERSON"}
      </p>
      <h2 id={titleId}>{currentName ? `Rename “${currentName}”` : "Who is this?"}</h2>
      <p id={descriptionId}>Everyone in this group will see this name on the face group.</p>
      <form className="face-name-form" onSubmit={submit} noValidate>
        <label htmlFor={inputId}>Name</label>
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          value={draft}
          maxLength={maxFaceNameLength * 2}
          autoComplete="off"
          spellCheck={false}
          disabled={busy !== null}
          aria-invalid={shownError ? true : undefined}
          aria-describedby={shownError ? errorId : undefined}
          onChange={(event) => {
            setDraft(event.target.value);
            setValidationError("");
            setServerErrorVisible(false);
          }}
        />
        {shownError && (
          <p id={errorId} className="face-cluster-confirm-error" role="alert">
            {shownError}
          </p>
        )}
        <div className="face-cluster-confirm-actions">
          {currentName && (
            <button
              type="button"
              className="face-cluster-confirm-cancel face-name-clear"
              disabled={busy !== null}
              aria-busy={busy === "clear"}
              onClick={clear}
            >
              {busy === "clear" ? <LoadingLabel>Removing…</LoadingLabel> : "Remove name"}
            </button>
          )}
          <button
            type="button"
            className="face-cluster-confirm-cancel"
            disabled={busy !== null}
            onClick={onDismiss}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="face-cluster-confirm-submit"
            disabled={busy !== null}
            aria-busy={busy === "save"}
          >
            {busy === "save" ? <LoadingLabel>Saving…</LoadingLabel> : "Save"}
          </button>
        </div>
      </form>
    </AnimatedPopupDialog>
  );
}
