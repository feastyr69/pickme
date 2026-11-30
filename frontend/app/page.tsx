"use client";

import { useState } from "react";
import { LoadingLabel } from "../components/Loading";
import { supabase } from "../lib/supabase";

export default function SignInPage() {
  const [error, setError] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  async function signIn() {
    if (signingIn) return;
    if (!supabase) {
      setError("Add your Supabase URL and anon key to web/.env.local.");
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
    <main className="auth-shell">
      <section className="auth-card">
        <a className="brand" href="/">
          pick<span>ME</span>
        </a>
        <p className="eyebrow">EVERY MOMENT, SHARED</p>
        <h1>
          Your event.
          <br />
          Every point of view.
        </h1>
        <p className="subtext">Bring everyone’s photos together in one place.</p>
        <button
          className="google-button"
          onClick={() => void signIn()}
          type="button"
          disabled={signingIn}
          aria-busy={signingIn}
        >
          {signingIn ? (
            <LoadingLabel>Connecting to Google…</LoadingLabel>
          ) : (
            <>
              <span aria-hidden="true">G</span> Continue with Google
            </>
          )}
        </button>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <p className="fine-print">Sign in to create a group or see the moments you’ve shared.</p>
      </section>
      <div className="photo-panel" aria-label="Colorful memory collage">
        <div className="photo photo-one" />
        <div className="photo photo-two" />
        <div className="photo photo-three" />
        <div className="photo-note">
          good times, together <span>✳</span>
        </div>
      </div>
    </main>
  );
}
