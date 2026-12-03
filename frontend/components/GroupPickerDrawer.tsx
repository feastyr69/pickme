"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useRouter } from "next/navigation";
import { LoadingLabel, Skeleton } from "./Loading";
import { supabase } from "../lib/supabase";

type Group = { id: string; name: string; created_at: string; is_owner: boolean };

const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";

type GroupPickerDrawerProps = {
  currentGroupID?: string;
  standalone?: boolean;
};

export default function GroupPickerDrawer({
  currentGroupID,
  standalone = false,
}: GroupPickerDrawerProps) {
  const router = useRouter();
  const shouldReduceMotion = useReducedMotion();
  const [open, setOpen] = useState(standalone);
  const [groups, setGroups] = useState<Group[]>([]);
  const [token, setToken] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const creatingRef = useRef(false);
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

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
        const response = await fetch(`${api}/api/groups`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!response.ok) throw new Error((await response.text()) || "Could not load groups.");
        if (cancelled) return;
        setToken(accessToken);
        setGroups((await response.json()) as Group[]);
        setError("");
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : "Could not load groups.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    setLoading(true);
    void loadGroups();
    return () => {
      cancelled = true;
    };
  }, [open, router]);

  useEffect(() => {
    if (!open || standalone) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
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

  async function createGroup(event: FormEvent) {
    event.preventDefault();
    if (creatingRef.current || loading || !token) return;
    const groupName = name.trim();
    if (!groupName) {
      setCreateError("Enter a group name.");
      return;
    }

    creatingRef.current = true;
    setCreateError("");
    setCreating(true);
    try {
      const response = await fetch(`${api}/api/groups`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ name: groupName }),
      });
      if (!response.ok) throw new Error((await response.text()) || "Could not create group.");
      const group = (await response.json()) as Group;
      setGroups((current) => [group, ...current.filter((item) => item.id !== group.id)]);
      setName("");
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

        <form className="group-picker-create" onSubmit={createGroup} aria-labelledby="create-group-title">
          <h2 id="create-group-title">Create a group</h2>
          <label htmlFor="group-picker-name">Group name</label>
          <input
            id="group-picker-name"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setCreateError("");
            }}
            placeholder="e.g. Summer weekend"
            required
            maxLength={100}
            disabled={creating || loading || !token}
          />
          {createError && <p className="group-picker-error" role="alert">{createError}</p>}
          <button type="submit" disabled={creating || loading || !token} aria-busy={creating}>
            {creating ? <LoadingLabel>Creating group…</LoadingLabel> : "Create group"}
          </button>
        </form>

        {error && (
          <p className="group-picker-error" role="alert">
            {error}
          </p>
        )}

        <div className="group-picker-list-heading">
          <h2>Your groups</h2>
          {!loading && <span>{groups.length}</span>}
        </div>
        {loading ? (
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
        ) : groups.length === 0 ? (
          <p className="group-picker-empty">Your groups will appear here after you create one.</p>
        ) : (
          <ul className="group-picker-list" aria-label="Groups">
            {groups.map((group) => {
              const isCurrent = group.id === currentGroupID;
              return (
                <li key={group.id}>
                  <Link
                    className={`group-picker-item${isCurrent ? " is-current" : ""}`}
                    href={`/groups/${encodeURIComponent(group.id)}`}
                    aria-current={isCurrent ? "page" : undefined}
                    onClick={() => setOpen(false)}
                  >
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
          onClick={() => setOpen(true)}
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
