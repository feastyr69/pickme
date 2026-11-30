"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { animate } from "animejs";
import GroupHeader from "../../components/GroupHeader";
import { LoadingLabel, Skeleton } from "../../components/Loading";
import { supabase } from "../../lib/supabase";

type Group = { id: string; name: string; created_at: string; is_owner: boolean };
const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";

function GroupGlyph({ className = "" }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3.75 7.5h6l1.7 1.8h8.8a1.75 1.75 0 0 1 1.75 1.75v6.2A1.75 1.75 0 0 1 20.25 19h-16.5A1.75 1.75 0 0 1 2 17.25v-8A1.75 1.75 0 0 1 3.75 7.5Z" />
      <path d="M2.4 10.1h19.2" />
    </svg>
  );
}

function AddGlyph({ className = "" }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export default function GroupsPage() {
  const router = useRouter();
  const shouldReduceMotion = useReducedMotion();
  const [token, setToken] = useState("");
  const [groups, setGroups] = useState<Group[]>([]);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const accentRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (shouldReduceMotion || !accentRef.current) return;
    const animation = animate(accentRef.current, {
      opacity: [0.55, 1],
      scale: [0.86, 1],
      duration: 700,
      ease: "out(3)",
    });
    return () => {
      animation.pause();
    };
  }, [shouldReduceMotion]);

  useEffect(() => {
    if (!supabase) {
      setError("Supabase is not configured.");
      setLoading(false);
      return;
    }
    void supabase.auth
      .getSession()
      .then(async ({ data, error: sessionError }) => {
        if (sessionError) throw sessionError;
        const accessToken = data.session?.access_token;
        if (!accessToken) {
          router.replace("/");
          return;
        }
        setToken(accessToken);
        const response = await fetch(`${api}/api/groups`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!response.ok) throw new Error((await response.text()) || "Could not load groups.");
        setGroups((await response.json()) as Group[]);
      })
      .catch((loadError: unknown) => {
        setError(loadError instanceof Error ? loadError.message : "Could not load groups.");
      })
      .finally(() => setLoading(false));
  }, [router]);

  async function createGroup(event: FormEvent) {
    event.preventDefault();
    setError("");
    setCreating(true);
    try {
      const response = await fetch(`${api}/api/groups`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!response.ok) throw new Error(await response.text());
      const group = (await response.json()) as Group;
      setGroups((current) => [group, ...current]);
      setName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create group");
    } finally {
      setCreating(false);
    }
  }

  async function signOut() {
    await supabase?.auth.signOut();
    router.replace("/");
  }

  return (
    <main className="ios-groups-page min-h-screen bg-[#f4f5f7] text-[#17191d]">
      <GroupHeader href="/" onSignOut={signOut} />

      <section
        className="ios-groups-content mx-auto w-full max-w-[1120px] px-5 pb-20 pt-10 sm:px-8 sm:pt-16 lg:px-12 lg:pt-[76px]"
        aria-labelledby="groups-title"
      >
        <motion.div
          initial={shouldReduceMotion ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: shouldReduceMotion ? 0 : 0.42, ease: [0.22, 1, 0.36, 1] }}
          className="ios-groups-intro"
        >
          <div className="ios-kicker mb-3 flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.14em] text-[#66716b]">
            <span ref={accentRef} className="size-2 rounded-full bg-[#44aa79]" aria-hidden="true" />
            Your people, your photos
          </div>
          <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
            <div>
              <h1
                id="groups-title"
                className="text-[clamp(2.5rem,7vw,4.25rem)] font-bold leading-[1.03] tracking-[-0.065em]"
              >
                Groups
              </h1>
              <p className="mt-3 max-w-xl text-[16px] leading-7 text-[#687079] sm:text-[17px]">
                A little place for everyone to share the moments worth keeping.
              </p>
            </div>
            <p
              className="ios-group-count shrink-0 text-sm font-medium text-[#7b828a]"
              role={loading ? "status" : undefined}
              aria-busy={loading}
            >
              {loading ? (
                <LoadingLabel>Loading groups</LoadingLabel>
              ) : (
                `${groups.length} ${groups.length === 1 ? "group" : "groups"}`
              )}
            </p>
          </div>
        </motion.div>

        <motion.form
          className="ios-create-card mt-9 rounded-[26px] border border-black/[0.055] bg-white p-5 shadow-[0_10px_35px_rgba(22,33,28,0.035)] sm:mt-11 sm:flex sm:items-end sm:gap-5 sm:p-6"
          onSubmit={createGroup}
          initial={shouldReduceMotion ? false : { opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{
            duration: shouldReduceMotion ? 0 : 0.44,
            delay: shouldReduceMotion ? 0 : 0.06,
            ease: [0.22, 1, 0.36, 1],
          }}
        >
          <div className="min-w-0 flex-1">
            <label className="mb-2 block text-sm font-semibold text-[#292d32]" htmlFor="group-name">
              Create a group
            </label>
            <input
              className="ios-group-input h-[52px] w-full rounded-[16px] border border-[#e4e7e8] bg-[#f8f9fa] px-4 text-[15px] text-[#202329] outline-none transition-[border-color,box-shadow,background-color] placeholder:text-[#9ba1a7] focus:border-[#61aa85] focus:bg-white focus:ring-4 focus:ring-[#21875e]/[0.10]"
              id="group-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Summer weekend"
              required
              maxLength={100}
              disabled={creating}
            />
          </div>
          <motion.button
            className="ios-primary-button mt-3 inline-flex h-[52px] w-full items-center justify-center gap-2 rounded-[16px] bg-[#1f8058] px-5 text-[15px] font-semibold text-white shadow-[0_6px_16px_rgba(31,128,88,0.18)] transition-colors hover:bg-[#196f4c] disabled:cursor-wait disabled:opacity-65 sm:mt-0 sm:w-auto"
            type="submit"
            disabled={creating || !token}
            aria-busy={creating}
            whileTap={shouldReduceMotion ? undefined : { scale: 0.98 }}
          >
            {creating ? (
              <LoadingLabel>Creating group…</LoadingLabel>
            ) : (
              <>
                Create group
                <AddGlyph className="size-[18px]" />
              </>
            )}
          </motion.button>
        </motion.form>

        <AnimatePresence initial={false}>
          {error && (
            <motion.p
              className="ios-error mt-4 rounded-2xl border border-[#f2d5d2] bg-[#fff5f3] px-4 py-3 text-sm leading-6 text-[#9d3027]"
              role="alert"
              initial={shouldReduceMotion ? false : { opacity: 0, y: -5 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -5 }}
            >
              {error}
            </motion.p>
          )}
        </AnimatePresence>

        {loading ? (
          <div
            className="ios-loading mt-9 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
            role="status"
            aria-label="Loading your groups"
            aria-busy="true"
          >
            {[0, 1, 2].map((item) => (
              <div
                className="min-h-[196px] rounded-[24px] border border-black/[0.055] bg-white p-5 shadow-[0_8px_26px_rgba(22,33,28,0.025)] sm:p-6"
                key={item}
                aria-hidden="true"
              >
                <Skeleton className="size-[46px] rounded-[16px]" />
                <Skeleton className="mt-5 h-5 w-2/3 rounded-md" />
                <Skeleton className="mt-2 h-4 w-24 rounded-md" />
                <Skeleton className="mt-6 h-3 w-32 rounded-md" />
              </div>
            ))}
          </div>
        ) : groups.length === 0 ? (
          <motion.div
            className="ios-empty-state mx-auto mt-10 max-w-[470px] rounded-[28px] border border-black/[0.05] bg-white px-6 py-10 text-center shadow-[0_10px_35px_rgba(22,33,28,0.025)] sm:mt-12 sm:px-12 sm:py-14"
            initial={shouldReduceMotion ? false : { opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: shouldReduceMotion ? 0 : 0.38 }}
          >
            <span className="mx-auto grid size-[62px] place-items-center rounded-[21px] bg-[#eaf5ef] text-[#21875e]">
              <GroupGlyph className="size-8" />
            </span>
            <h2 className="mt-5 text-[21px] font-semibold tracking-[-0.035em]">
              Your first group starts here
            </h2>
            <p className="mx-auto mt-2 max-w-[340px] text-[15px] leading-6 text-[#727982]">
              Create a group above, then invite everyone to add their photos.
            </p>
          </motion.div>
        ) : (
          <motion.div
            className="ios-group-grid mt-8 grid grid-cols-1 gap-4 sm:mt-9 sm:grid-cols-2 lg:grid-cols-3"
            initial="hidden"
            animate="show"
            variants={{
              hidden: {},
              show: { transition: { staggerChildren: shouldReduceMotion ? 0 : 0.055 } },
            }}
          >
            {groups.map((group) => (
              <motion.div
                key={group.id}
                layout={!shouldReduceMotion}
                variants={{
                  hidden: { opacity: 0, y: shouldReduceMotion ? 0 : 12 },
                  show: { opacity: 1, y: 0 },
                }}
                transition={{ duration: shouldReduceMotion ? 0 : 0.3, ease: [0.22, 1, 0.36, 1] }}
                whileHover={shouldReduceMotion ? undefined : { y: -3 }}
              >
                <Link
                  className="ios-group-card group block min-h-[196px] rounded-[24px] border border-black/[0.055] bg-white p-5 shadow-[0_8px_26px_rgba(22,33,28,0.025)] transition-[border-color,box-shadow] hover:border-[#c9dfd1] hover:shadow-[0_14px_36px_rgba(22,33,28,0.07)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#23855d] sm:p-6"
                  href={`/groups/${encodeURIComponent(group.id)}`}
                >
                  <span className="grid size-[46px] place-items-center rounded-[16px] bg-[#eaf5ef] text-[#21875e] transition-colors group-hover:bg-[#def0e6]">
                    <GroupGlyph className="size-[25px]" />
                  </span>
                  <div className="mt-5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="break-words text-[19px] font-semibold leading-6 tracking-[-0.035em]">
                        {group.name}
                      </h2>
                      <p className="mt-1.5 text-[13px] text-[#81878e]">
                        {group.is_owner ? "Owned by you" : "Shared with you"}
                      </p>
                    </div>
                    <span
                      className="grid size-8 shrink-0 place-items-center rounded-full bg-[#f5f6f7] text-[#697079] transition-[background,color,transform] group-hover:translate-x-0.5 group-hover:bg-[#eaf5ef] group-hover:text-[#21875e]"
                      aria-hidden="true"
                    >
                      <svg
                        className="size-4"
                        viewBox="0 0 20 20"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M4 10h12M10 4l6 6-6 6" />
                      </svg>
                    </span>
                  </div>
                  <p className="mt-5 text-[12px] font-medium text-[#9ba1a7]">
                    Created{" "}
                    {new Date(group.created_at).toLocaleDateString(undefined, {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })}
                  </p>
                </Link>
              </motion.div>
            ))}
          </motion.div>
        )}
      </section>
    </main>
  );
}
