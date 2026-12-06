import { Skeleton } from "../../../../../components/Loading";

export default function PhotoSkeleton() {
  return (
    <div
      className="ios-photo-loading grid grid-cols-2 gap-x-2.5 gap-y-2 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4"
      role="status"
      aria-label="Loading photos"
      aria-busy="true"
    >
      {[0, 1, 2, 3, 4, 5, 6, 7].map((item) => (
        <div
          className="aspect-square rounded-[20px] border border-black/[0.045] bg-[var(--color-surface)] p-2.5 shadow-sm"
          key={item}
          aria-hidden="true"
        >
          <Skeleton className="size-full rounded-[14px]" />
        </div>
      ))}
    </div>
  );
}
