"use client";

import Image from "next/image";
import { useState } from "react";
import { LoadingLabel } from "../components/Loading";
import styles from "./landing.module.css";
import { supabase } from "../lib/supabase";

export default function SignInPage() {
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
      const requestedReturnTo = new URLSearchParams(location.search).get("next");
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
    <main className={styles.page}>
      <section className={styles.hero} aria-labelledby="landing-title">
        <a className="brand" href="/" aria-label="pickME">pick<span>ME</span></a>
        <h1 id="landing-title">Everyone’s event photos, together.</h1>
        <p className={styles.description}>
          Bring everyone’s event photos into one shared album. Invite your group to add their shots,
          find photos by face, and download the originals at full resolution.
        </p>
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
      </section>

      <div className={styles.portrait}>
        <Image src="/pickme.png" width={1095} height={1365} sizes="(max-width: 599px) 100vw, min(88vw, 44svh, 640px)" alt="" />
      </div>
    </main>
  );
}
