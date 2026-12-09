"use client";

import { initialReadError, initialReadSignal } from "../lib/initialRead";
import { FormEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { usePathname, useRouter } from "next/navigation";
import LinkPendingStatus from "./LinkPendingStatus";
import { LoadingLabel, Skeleton } from "./Loading";
import SlowServerNotice, { useSlowServerStatus } from "./SlowServerNotice";
import { supabase } from "../lib/supabase";

type Group = { id: string; name: string; created_at: string; is_owner: boolean; expires_at: string | null };

const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";
const wizardSpring = { type: "spring", stiffness: 360, damping: 30, mass: 0.85 } as const;

const cupPositions = ["Left cup", "Middle cup", "Right cup"];
const groupLifetimeOptions = [3, 5, 7];
const cupSlots = [
  [0, 1, 2, 2, 1],
  [1, 0, 0, 1, 2],
  [2, 2, 1, 0, 0],
] as const;
const startingCupOrder = [0, 1, 2];
const shuffledCupOrder = [...startingCupOrder].sort(
  (first, second) => cupSlots[first][4] - cupSlots[second][4],
);
// Each pair crosses in opposite directions as they swap slots.
const cupPaths = cupSlots.map((slots, index) => {
  const x = ["0%"];
  const y = [0];
  for (let move = 1; move < slots.length; move++) {
    const from = slots[move - 1];
    const to = slots[move];
    for (const progress of [0.25, 0.5, 0.75, 1]) {
      const angle = progress * Math.PI;
      const slot = from + (to - from) * (1 - Math.cos(angle)) / 2;
      x.push(`${(slot - index) * 100}%`);
      y.push(progress === 1 ? 0 : Math.sign(from - to) * Math.sin(angle) * 24);
    }
  }
  return { x, y };
});

function shuffleLifetimes() {
  const remaining = [...groupLifetimeOptions];
  return cupPositions.map(() => remaining.splice(Math.floor(Math.random() * remaining.length), 1)[0]);
}

type GroupPickerDrawerProps = {
  currentGroupID?: string;
  standalone?: boolean;
  onOpenChange?: (open: boolean) => void;
};

export default function GroupPickerDrawer({
  currentGroupID,
  standalone = false,
  onOpenChange,
}: GroupPickerDrawerProps) {
  const router = useRouter();
  const pathname = usePathname();
  const shouldReduceMotion = useReducedMotion();
  const [open, setOpen] = useState(standalone);
  useEffect(() => {
    if (!standalone) setOpen(false);
  }, [pathname, standalone]);
  useLayoutEffect(() => {
    onOpenChange?.(open);
  }, [onOpenChange, open]);
  const [groups, setGroups] = useState<Group[]>([]);
  const prefetchedGroupIDs = new Set(
    groups.filter((group) => group.id !== currentGroupID).slice(0, 3).map((group) => group.id),
  );
  const [token, setToken] = useState("");
  const [name, setName] = useState("");
  const [step, setStep] = useState<1 | 2>(1);
  const [cupLifetimes, setCupLifetimes] = useState(groupLifetimeOptions);
  const [cupPhase, setCupPhase] = useState<"preview" | "shuffle" | "pick">("preview");
  const [previewTime, setPreviewTime] = useState(0);
  const [selectedCup, setSelectedCup] = useState<number | null>(null);
  const duration = selectedCup === null ? null : cupLifetimes[selectedCup];
  const cupsReady = cupPhase === "pick";
  const shuffling = cupPhase === "shuffle" && !shouldReduceMotion;
  const previewing = cupPhase === "preview";
  const cupOrder = cupsReady ? shuffledCupOrder : startingCupOrder;
  const [wizardVisible, setWizardVisible] = useState(false);
  const wizardRef = useRef<HTMLDialogElement>(null);
  const outsidePress = useRef(false);
  const cupHeadingRef = useRef<HTMLHeadingElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const createTriggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const wizard = wizardRef.current;
    if (!wizardVisible || !wizard) return;
    if (!wizard.open) wizard.showModal();
    if (step === 1) nameRef.current?.focus();
    else cupHeadingRef.current?.focus();
  }, [step, wizardVisible]);

  useEffect(() => {
    if (!wizardVisible || step !== 2) return;
    if (cupPhase === "shuffle" && shouldReduceMotion) {
      setCupPhase("pick");
    }
  }, [step, wizardVisible, cupPhase, shouldReduceMotion]);
  const [error, setError] = useState("");
  const [readAttempt, setReadAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const creatingRef = useRef(false);
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const fade = { duration: shouldReduceMotion ? 0.1 : 0.18 };

  const slowStatus = useSlowServerStatus(open && loading, readAttempt);

  function dismissWizard() {
    if (!creatingRef.current) setWizardVisible(false);
  }

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const signal = initialReadSignal(controller.signal);

    async function loadGroups() {
      if (!supabase) {
        setError("Supabase is not configured.");
        setLoading(false);
        return;
      }
      try {
        const { data, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;
        const accessToken = data.session?.access_token;
        if (!accessToken) {
          router.replace("/");
          return;
        }
        signal.throwIfAborted();
        const response = await fetch(`${api}/api/groups`, {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal,
        });
        if (!response.ok) throw new Error((await response.text()) || "Could not load groups.");
        const groups = (await response.json()) as Group[];
        signal.throwIfAborted();
        setToken(accessToken);
        setGroups(groups);
        setError("");
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setError(initialReadError(loadError, "Could not load groups."));
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    setLoading(true);
    setError("");
    void loadGroups();
    return () => controller.abort();
  }, [open, router, readAttempt]);

  useEffect(() => {
    if (!open || standalone) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (wizardRef.current?.open) return;
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        return;
      }
      if (event.key !== "Tab") return;

      const panel = panelRef.current;
      if (!panel) return;
      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      } else if (!panel.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (!standalone) triggerRef.current?.focus();
    };
  }, [open, standalone]);

  useEffect(() => {
    if (!open) return;
    const nextExpiry = Math.min(...groups.flatMap((group) =>
      group.expires_at ? [Date.parse(group.expires_at)] : [],
    ));
    if (!Number.isFinite(nextExpiry)) return;
    const timer = window.setTimeout(() => {
      setGroups((current) => current.filter((group) =>
        !group.expires_at || Date.parse(group.expires_at) > Date.now(),
      ));
    }, Math.max(0, nextExpiry - Date.now()));
    return () => window.clearTimeout(timer);
  }, [open, groups]);

  async function createGroup(event: FormEvent) {
    event.preventDefault();
    if (creatingRef.current || loading || !token) return;
    const groupName = name.trim();
    if (!groupName) {
      setCreateError("Enter a group name.");
      return;
    }

    if (step === 1) {
      if (previewing) setPreviewTime(Date.now());
      setStep(2);
      return;
    }
    if (duration === null) return;
    creatingRef.current = true;
    setCreateError("");
    setCreating(true);
    try {
      const response = await fetch(`${api}/api/groups`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ name: groupName, duration_days: duration }),
      });
      if (!response.ok) throw new Error((await response.text()) || "Could not create group.");
      const group = (await response.json()) as Group;
      setGroups((current) => [group, ...current.filter((item) => item.id !== group.id)]);
      setWizardVisible(false);
    } catch (failure) {
      setCreateError(failure instanceof Error ? failure.message : "Could not create group.");
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  }

  const drawer = open && (
    <motion.div
      key="group-picker-backdrop"
      className={`group-picker-backdrop${standalone ? " is-standalone" : ""}`}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: shouldReduceMotion ? 0 : 0.18 }}
      onMouseDown={(event) => {
        if (!standalone && event.target === event.currentTarget) setOpen(false);
      }}
    >
      <motion.aside
        ref={panelRef}
        id="group-picker-dialog"
        className="group-picker-panel"
        role={standalone ? "region" : "dialog"}
        aria-modal={standalone ? undefined : true}
        aria-labelledby="group-picker-title"
        tabIndex={-1}
        initial={shouldReduceMotion ? { opacity: 0 } : { x: "-100%" }}
        animate={{ x: 0, opacity: 1 }}
        exit={shouldReduceMotion ? { opacity: 0 } : { x: "-100%" }}
        transition={{
          type: "spring",
          stiffness: shouldReduceMotion ? 1000 : 340,
          damping: 34,
          mass: 0.85,
        }}
      >
        <div className="group-picker-header">
          <div>
            <p className="eyebrow">YOUR SPACES</p>
            <h1 id="group-picker-title">Choose a group</h1>
            <p>Switch to another group or start a new one.</p>
          </div>
          {!standalone && (
            <button
              ref={closeRef}
              className="group-picker-close"
              type="button"
              aria-label="Close group picker"
              onClick={() => setOpen(false)}
            >
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="m6 6 12 12M18 6 6 18" />
              </svg>
            </button>
          )}
        </div>

        <dialog
          ref={wizardRef}
          className="group-create-wizard"
          aria-labelledby="create-group-title"
          onCancel={(event) => {
            event.preventDefault();
            dismissWizard();
          }}
          onClose={() => createTriggerRef.current?.focus()}
          onPointerDown={(event) => {
            outsidePress.current = event.target === event.currentTarget;
          }}
          onPointerUp={(event) => {
            outsidePress.current &&= event.target === event.currentTarget;
          }}
          onPointerCancel={() => { outsidePress.current = false; }}
          onClick={(event) => {
            if (outsidePress.current && event.target === event.currentTarget) dismissWizard();
            outsidePress.current = false;
          }}
        >
          <div className="group-create-wizard-layer" inert={!wizardVisible}>
            <AnimatePresence onExitComplete={() => wizardRef.current?.close()}>
              {wizardVisible && (
                <motion.div
                  key="backdrop"
                  className="group-create-wizard-backdrop"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={fade}
                  aria-hidden="true"
                />
              )}
              {wizardVisible && (
                <motion.form
                  key="wizard"
                  className="group-picker-create"
                  onSubmit={createGroup}
                  initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
                  transition={shouldReduceMotion ? fade : { ...wizardSpring, opacity: fade }}
                >
                  <div className="group-create-wizard-header">
                    <h2 id="create-group-title">{step === 1 ? "Name your group" : "Set an expiration"}</h2>
                    <button
                      className="group-picker-close"
                      type="button"
                      aria-label="Close creation wizard"
                      disabled={creating}
                      onClick={dismissWizard}
                    >
                      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path d="m6 6 12 12M18 6 6 18" />
                      </svg>
                    </button>
                  </div>
                  <div className="group-create-wizard-progress">
                    <p role="status">Step {step} of 2</p>
                    <span className="group-create-wizard-track" aria-hidden="true">
                      <motion.span
                        initial={false}
                        animate={{ scaleX: step / 2 }}
                        transition={shouldReduceMotion ? { duration: 0 } : fade}
                      />
                    </span>
                  </div>
                  <motion.div
                    key={step}
                    className="group-create-wizard-fields"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={fade}
                  >
                    {step === 1 ? (
                      <>
                        <label htmlFor="group-picker-name">Group name</label>
                        <input
                          ref={nameRef}
                          id="group-picker-name"
                          value={name}
                          onChange={(event) => {
                            setName(event.target.value);
                            setCreateError("");
                          }}
                          placeholder="e.g. Summer weekend"
                          required
                          maxLength={100}
                        />
                      </>
                    ) : (
                      <>
                        <h3 ref={cupHeadingRef} id="group-lifetime-heading" tabIndex={-1}>
                          When will the group expire?
                        </h3>
                        <div className="group-lifetime-cups" role="group" aria-labelledby="group-lifetime-heading">
                          {cupOrder.map((cup, position) => {
                            const label = cupPositions[position];
                            const chosen = selectedCup === cup;
                            const days = cupLifetimes[cup];
                            const expiry = new Date(previewTime + days * 86_400_000);
                            const shortExpiry = expiry.toLocaleDateString(undefined, { month: "short", day: "numeric" });
                            const cupLabel = previewing
                              ? `${label}, ${days} days, estimated expiry ${shortExpiry}`
                              : chosen ? `${label}, ${days} days` : label;
                            return (
                              <motion.button
                                key={`${cupsReady ? "settled" : "moving"}-${cup}`}
                                className={`group-lifetime-cup${chosen ? " is-chosen" : ""}`}
                                type="button"
                                aria-label={cupLabel}
                                aria-disabled={selectedCup !== null || undefined}
                                disabled={!cupsReady}
                                initial={{ x: "0%", y: 0 }}
                                variants={{ shuffle: cupPaths[cup], still: { x: "0%", y: 0 } }}
                                animate={shuffling ? "shuffle" : "still"}
                                transition={shuffling ? { duration: 2, ease: "linear" } : { duration: 0 }}
                                onAnimationComplete={(animation) => {
                                  if (cup === 0 && animation === "shuffle") setCupPhase("pick");
                                }}
                                onClick={() => setSelectedCup((current) => current ?? cup)}
                              >
                                <span className="group-lifetime-cup-shape" aria-hidden="true" />
                                <span className="group-lifetime-cup-label" aria-hidden="true">
                                  {chosen || previewing ? `${days} days` : "?"}
                                  {previewing && <span className="group-lifetime-cup-date">{shortExpiry}</span>}
                                </span>
                              </motion.button>
                            );
                          })}
                        </div>
                        <p className="group-lifetime-status" role="status">
                          {duration !== null
                            ? `${duration} days · Estimated expiry ${new Date(previewTime + duration * 86_400_000).toLocaleString()}`
                            : previewing
                              ? "Memorize responsibly."
                              : cupsReady ? "Pick a cup. No appeals." : "Shuffling…"}
                        </p>
                        {duration !== null && (
                          <p className="group-expiry-notice">
                            <strong>This expiration date is fixed.</strong> When the group expires, it and all its photos will be permanently deleted.
                          </p>
                        )}
                      </>
                    )}
                  </motion.div>
                  {createError && <p className="group-picker-error" role="alert">{createError}</p>}
                  <div className="group-create-wizard-actions">
                    {step === 2 && (
                      <button
                        className="group-create-wizard-back"
                        type="button"
                        disabled={creating}
                        onClick={() => {
                          setCreateError("");
                          if (!cupsReady) setCupPhase("preview");
                          setStep(1);
                        }}
                      >
                        Back
                      </button>
                    )}
                    {step === 2 && previewing ? (
                      <button
                        type="button"
                        onClick={() => {
                          cupHeadingRef.current?.focus();
                          setCupPhase(shouldReduceMotion ? "pick" : "shuffle");
                        }}
                      >
                        Ready
                      </button>
                    ) : (
                      <button
                        type="submit"
                        disabled={creating || loading || !token || (step === 2 && duration === null)}
                        aria-busy={creating}
                      >
                        {creating ? <LoadingLabel>Creating group…</LoadingLabel> : step === 1 ? "Continue" : "Create group"}
                      </button>
                    )}
                  </div>
                </motion.form>
              )}
            </AnimatePresence>
          </div>
        </dialog>

        {error && (
          <>
            <p className="group-picker-error" role="alert">{error}</p>
            <button type="button" onClick={() => setReadAttempt((attempt) => attempt + 1)}>Try again</button>
          </>
        )}

        <div className="group-picker-list-heading">
          <h2>Your groups</h2>
          {!loading && <span>{groups.length}</span>}
          <button
            ref={createTriggerRef}
            className="group-picker-add"
            type="button"
            aria-label="Create a group"
            aria-haspopup="dialog"
            disabled={loading || !token}
            onClick={() => {
              setName("");
              setStep(1);
              setCupLifetimes(shuffleLifetimes());
              setCupPhase("preview");
              setSelectedCup(null);
              setCreateError("");
              outsidePress.current = false;
              setWizardVisible(true);
            }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </div>
        {loading ? (
          <SlowServerNotice status={slowStatus}>
            <div
              className="group-picker-loading"
              role="status"
              aria-label="Loading your groups"
              aria-busy="true"
            >
              {[0, 1, 2].map((item) => (
                <div className="group-picker-skeleton" key={item} aria-hidden="true">
                  <Skeleton className="size-10 rounded-[14px]" />
                  <div className="min-w-0 flex-1">
                    <Skeleton className="h-4 w-2/3 rounded-md" />
                    <Skeleton className="mt-2 h-3 w-20 rounded-md" />
                  </div>
                </div>
              ))}
            </div>
          </SlowServerNotice>
        ) : groups.length === 0 ? (
          <p className="group-picker-empty">Your groups will appear here after you create one.</p>
        ) : (
          <ul className="group-picker-list" aria-label="Groups">
            {groups.map((group) => {
              const isCurrent = group.id === currentGroupID;
              return (
                <li key={group.id}>
                  <Link
                    className={`group-picker-item relative${isCurrent ? " is-current" : ""}`}
                    href={`/groups/${encodeURIComponent(group.id)}`}
                    aria-current={isCurrent ? "page" : undefined}
                    prefetch={prefetchedGroupIDs.has(group.id) ? true : undefined}
                    onNavigate={isCurrent && !standalone ? () => setOpen(false) : undefined}
                  >
                    <LinkPendingStatus />
                    <span className="group-picker-icon" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none">
                        <path d="M3.75 7.5h6l1.7 1.8h8.8a1.75 1.75 0 0 1 1.75 1.75v6.2A1.75 1.75 0 0 1 20.25 19h-16.5A1.75 1.75 0 0 1 2 17.25v-8A1.75 1.75 0 0 1 3.75 7.5Z" />
                        <path d="M2.4 10.1h19.2" />
                      </svg>
                    </span>
                    <span className="group-picker-item-copy">
                      <span className="group-picker-item-name">{group.name}</span>
                      <span className="group-picker-item-meta">
                        {isCurrent
                          ? "Current group"
                          : group.is_owner
                            ? "Owned by you"
                            : "Shared with you"}
                      </span>
                    </span>
                    {isCurrent && (
                      <span className="group-picker-current-mark" aria-hidden="true">
                        ✓
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </motion.aside>
    </motion.div>
  );

  return (
    <>
      {!standalone && (
        <button
          ref={triggerRef}
          className="back-link group-panel-trigger group-picker-trigger"
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls="group-picker-dialog"
          onClick={() => {
            setLoading(true);
            setError("");
            setOpen(true);
          }}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M4 7h16M4 12h16M4 17h16" />
            <circle cx="8" cy="7" r="1.7" fill="var(--color-surface)" />
            <circle cx="15" cy="12" r="1.7" fill="var(--color-surface)" />
            <circle cx="10" cy="17" r="1.7" fill="var(--color-surface)" />
          </svg>
          <span>Switch group</span>
        </button>
      )}
      {typeof document !== "undefined" &&
        createPortal(<AnimatePresence>{drawer}</AnimatePresence>, document.body)}
    </>
  );
}
