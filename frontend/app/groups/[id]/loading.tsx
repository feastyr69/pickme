import GroupSkeleton from "./GroupSkeleton";

export default function Loading() {
  return (
    <main className="groups-shell ios-group-page">
      <section className="gallery-content">
        <GroupSkeleton />
      </section>
    </main>
  );
}
