import Link from "next/link";
import { useState } from "react";
import { LoadingLabel } from "./Loading";

type GroupHeaderProps = {
  href: string;
  onSignOut: () => void | Promise<void>;
};

export default function GroupHeader({ href, onSignOut }: GroupHeaderProps) {
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <header className="ios-topbar sticky top-0 z-20 flex h-[68px] items-center justify-between border-b border-[var(--color-border)] bg-[var(--color-canvas)]/90 px-5 backdrop-blur-xl sm:px-8 lg:px-12">
      <Link className="brand no-underline" href={href} aria-label="pickME">
        pick<span>ME</span>
      </Link>
      <button
        className="ios-signout"
        onClick={() => void signOut()}
        type="button"
        disabled={signingOut}
        aria-busy={signingOut}
      >
        {signingOut ? (
          <LoadingLabel>Fucking out…</LoadingLabel>
        ) : (
          <>
            <svg
              className="ios-signout-icon"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
            >
              <path d="m10 17 5-5-5-5M15 12H3" />
              <path d="M13 4h5a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-5" />
            </svg>
            <span>Fuck out</span>
          </>
        )}
      </button>
    </header>
  );
}
