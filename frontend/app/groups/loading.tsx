import { Skeleton } from "../../components/Loading";

export default function Loading() {
  return (
    <main className="ios-groups-page min-h-screen bg-[var(--color-canvas)]">
      <div className="w-full max-w-[440px] space-y-3 p-5" role="status" aria-label="Loading groups">
        <Skeleton className="mb-5 block h-8 w-40 rounded-lg" />
        {[0, 1, 2].map((row) => (
          <Skeleton className="block h-16 w-full rounded-xl" key={row} />
        ))}
      </div>
    </main>
  );
}
