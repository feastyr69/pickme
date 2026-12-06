import { Skeleton } from "../../../components/Loading";

export default function GroupSkeleton() {
  return (
    <div
      className="group-page-loading"
      role="status"
      aria-label="Loading group"
      aria-busy="true"
    >
      <Skeleton className="h-11 w-2/3 max-w-[440px] rounded-xl" />
      <Skeleton className="mb-7 mt-3 h-4 w-36 rounded-md" />
      <div className="photo-upload-card">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex-1">
            <Skeleton className="h-6 w-36 rounded-md" />
            <Skeleton className="mt-2 h-4 w-56 max-w-full rounded-md" />
          </div>
          <Skeleton className="h-12 w-44 rounded-[14px]" />
        </div>
      </div>
      <GroupCollectionSkeleton />
    </div>
  );
}

export function GroupCollectionSkeleton() {
  return (
    <div aria-hidden="true" className="mt-7 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {[0, 1, 2, 3].map((item) => (
        <Skeleton className="aspect-square rounded-[22px]" key={item} />
      ))}
    </div>
  );
}
