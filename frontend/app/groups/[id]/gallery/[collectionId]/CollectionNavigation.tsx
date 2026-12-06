import Link from "next/link";
import LinkPendingStatus from "../../../../../components/LinkPendingStatus";

export function collectionTitle(collectionId: string) {
  switch (collectionId) {
    case "all": return "All photos";
    case "no-faces": return "No faces";
    case "unprocessed": return "Unprocessed";
    case "unsure": return "Unsure";
    default: return "Photos with this face";
  }
}

export function CollectionBackLink({ groupId }: { groupId: string }) {
  return (
    <Link
      className="ios-back-link relative inline-flex min-h-11 items-center gap-2 rounded-full pr-3 text-[14px] font-semibold text-[var(--color-muted)] transition-colors hover:text-[var(--color-primary-pressed)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)]"
      href={`/groups/${encodeURIComponent(groupId)}`}
      prefetch={true}
    >
      <span
        className="grid size-8 place-items-center rounded-full bg-[var(--color-surface)] text-[var(--color-muted)] shadow-sm"
        aria-hidden="true"
      >
        <svg
          className="size-[17px]"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M16 10H4m6 6-6-6 6-6" />
        </svg>
      </span>
      Back to group
      <LinkPendingStatus />
    </Link>
  );
}
