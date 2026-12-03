"use client";

import Image from "next/image";
import { useState } from "react";
import { LoadingLabel } from "./Loading";
import styles from "../app/landing.module.css";
import { supabase } from "../lib/supabase";

export default function GoogleSignIn({ returnTo: inviteReturnTo }: { returnTo?: string }) {
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState("");
  async function signIn() {
    if (signingIn) return;
    if (!supabase) {
      setError("Sign-in is temporarily unavailable. Please try again later.");
      return;
    }
    setSigningIn(true);
    setError("");
    try {
      const requestedReturnTo = inviteReturnTo ?? new URLSearchParams(location.search).get("next");
      const returnTo =
        requestedReturnTo?.startsWith("/") && !requestedReturnTo.startsWith("//")
          ? requestedReturnTo
          : "/groups";
      const redirect = new URL(returnTo, location.origin);
      const redirectTo =
        redirect.origin === location.origin ? redirect.href : `${location.origin}/groups`;
      const { error: signInError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo },
      });
      if (signInError) throw signInError;
    } catch (signInError) {
      setError(signInError instanceof Error ? signInError.message : "Could not start sign in.");
      setSigningIn(false);
    }
  }
  return (
    <>
      <button
        className={styles.google}
        onClick={() => void signIn()}
        type="button"
        disabled={signingIn}
        aria-busy={signingIn}
      >
        {signingIn ? <LoadingLabel>Connecting to Google…</LoadingLabel> : (
          <>
            <Image src="/landing/google-g.png" width={20} height={20} alt="" unoptimized />
            Continue with Google
          </>
        )}
      </button>
      {error && <p className={styles.error} role="alert">{error}</p>}
    </>
  );
}
