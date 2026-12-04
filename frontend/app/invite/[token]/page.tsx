"use client";

import { initialReadError, initialReadSignal } from "../../../lib/initialRead";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import GoogleSignIn from "../../../components/GoogleSignIn";
import LandingShell from "../../../components/LandingShell";
import styles from "../../landing.module.css";
import { LoadingLabel } from "../../../components/Loading";
import { supabase } from "../../../lib/supabase";

type InviteDetails = { group_id: string; group_name: string; expires_at: string };

const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";

export default function InvitePage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const [details, setDetails] = useState<InviteDetails | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState("");

  const loadInvite = useCallback(async (signal: AbortSignal) => {
    if (!supabase) throw new Error("Supabase is not configured.");
    const { data, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    signal.throwIfAborted();
    const accessToken = data.session?.access_token;
    if (!accessToken) {
      setSignedIn(false);
      return;
    }

    setSignedIn(true);
    const response = await fetch(`${api}/api/invites/${encodeURIComponent(token)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal,
    });
    if (!response.ok)
      throw new Error((await response.text()) || "This invite link is invalid or expired.");
    setDetails((await response.json()) as InviteDetails);
  }, [token]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void loadInvite(initialReadSignal(controller.signal))
      .catch((loadError: unknown) => {
        if (controller.signal.aborted) return;
        setError(
          initialReadError(loadError, "Could not load this invitation."),
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [loadInvite, readAttempt]);

  async function acceptInvite() {
    if (!supabase) {
      setError("Supabase is not configured.");
      return;
    }
    setAccepting(true);
    setError("");
    try {
      const { data, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const accessToken = data.session?.access_token;
      if (!accessToken) throw new Error("Sign in before accepting this invitation.");
      const response = await fetch(`${api}/api/invites/${encodeURIComponent(token)}/accept`, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!response.ok)
        throw new Error((await response.text()) || "Could not accept this invitation.");
      const result = (await response.json()) as { group_id: string };
      router.replace(`/groups/${encodeURIComponent(result.group_id)}`);
    } catch (acceptError) {
      setError(acceptError instanceof Error ? acceptError.message : "Could not accept this invitation.");
      setAccepting(false);
    }
  }

  return (
    <LandingShell
      titleId={loading ? undefined : "invite-title"}
      portrait={loading ? "hidden" : details ? "invite" : "signin"}
    >
      {loading ? (
        <p role="status"><LoadingLabel>Loading invitation…</LoadingLabel></p>
      ) : error && !details ? (
        <>
          <h1 id="invite-title">Invitation unavailable</h1>
          <p className={styles.description} role="alert">{error}</p>
          <button className={styles.google} type="button" onClick={() => setReadAttempt((attempt) => attempt + 1)}>Try again</button>
          <Link className={styles.google} href="/groups">Go to groups</Link>
        </>
      ) : !signedIn ? (
        <>
          <h1 id="invite-title">Sign in to join</h1>
          <p className={styles.description}>
            Continue with Google to accept your group invitation.
          </p>
          <GoogleSignIn returnTo={`/invite/${encodeURIComponent(token)}`} />
        </>
      ) : details ? (
        <>
          <h1 id="invite-title">Join {details.group_name}</h1>
          <p className={styles.description}>
            This invitation can be used by multiple people until{" "}
            {new Date(details.expires_at).toLocaleString()}.
          </p>
          <button
            className={`${styles.google} ${styles.accept}`}
            type="button"
            disabled={accepting}
            aria-busy={accepting}
            onClick={() => void acceptInvite()}
          >
            {accepting ? <LoadingLabel>Joining group…</LoadingLabel> : "Accept invitation"}
          </button>
          {error && <p className={styles.error} role="alert">{error}</p>}
        </>
      ) : null}
    </LandingShell>
  );
}
