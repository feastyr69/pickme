"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { supabase } from "../lib/supabase";

export default function SignedInRedirect() {
  const router = useRouter();

  useEffect(() => {
    if (!supabase) return;
    let cancelled = false;

    void supabase.auth.getSession().then(
      ({ data, error }) => {
        if (!cancelled && !error && data.session) router.replace("/groups");
      },
      () => {
        // Leave the sign-in page available if the session cannot be read.
      },
    );

    return () => {
      cancelled = true;
    };
  }, [router]);

  return null;
}
