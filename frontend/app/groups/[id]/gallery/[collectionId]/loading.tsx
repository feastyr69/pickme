import PhotoSkeleton from "./PhotoSkeleton";
import { Skeleton } from "../../../../../components/Loading";

export default function Loading() {
  return (
    <main className="ios-gallery-page min-h-screen">
      <section className="ios-gallery-content mx-auto w-full max-w-[1240px] px-5 pb-20 pt-4 sm:px-8 sm:pt-10 lg:px-12">
        <Skeleton className="mb-7 mt-8 block h-[2.35rem] w-[min(68vw,22rem)] rounded-xl sm:h-[3.7rem]" />
        <PhotoSkeleton />
      </section>
    </main>
  );
}
