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
    <header className="ios-topbar sticky top-0 z-20 flex h-[68px] items-center justify-between border-b border-black/[0.06] bg-white/85 px-5 backdrop-blur-xl sm:px-8 lg:px-12">
      <Link className="brand no-underline" href={href} aria-label="pickME">
        pick<span>ME</span>
      </Link>
      <button
        className="ios-signout min-h-11 rounded-full px-4 text-sm font-semibold text-[var(--color-muted)] transition-colors hover:bg-black/[0.045] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)]"
        onClick={() => void signOut()}
        type="button"
        disabled={signingOut}
        aria-busy={signingOut}
      >
        {signingOut ? <LoadingLabel>Signing out…</LoadingLabel> : "Sign out"}
      </button>
    </header>
  );
}
