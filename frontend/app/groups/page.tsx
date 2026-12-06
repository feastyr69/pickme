"use client";

import { useEffect, useState } from "react";
import GroupPickerDrawer from "../../components/GroupPickerDrawer";

export default function GroupsPage() {
  const [currentGroupID, setCurrentGroupID] = useState<string>();

  useEffect(() => {
    setCurrentGroupID(new URLSearchParams(window.location.search).get("current") ?? undefined);
  }, []);

  return (
    <main className="ios-groups-page min-h-screen bg-[var(--color-canvas)] text-[var(--color-ink)]">
      <GroupPickerDrawer standalone currentGroupID={currentGroupID} />
    </main>
  );
}
