"use client";

import { useLinkStatus } from "next/link";
import { Spinner } from "./Loading";

export default function LinkPendingStatus() {
  const { pending } = useLinkStatus();

  return (
    <span className="pointer-events-none absolute inset-0 z-10 grid place-items-center" role="status">
      {pending && (
        <span className="grid size-9 place-items-center rounded-full bg-[var(--color-surface)] text-[var(--color-primary)] shadow-md">
          <Spinner className="size-5" />
          <span className="sr-only">Opening…</span>
        </span>
      )}
    </span>
  );
}
