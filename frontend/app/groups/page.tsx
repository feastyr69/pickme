"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import GroupHeader from "../../components/GroupHeader";
import GroupPickerDrawer from "../../components/GroupPickerDrawer";
import { supabase } from "../../lib/supabase";

export default function GroupsPage() {
  const router = useRouter();
  const [currentGroupID, setCurrentGroupID] = useState<string>();

  useEffect(() => {
    setCurrentGroupID(new URLSearchParams(window.location.search).get("current") ?? undefined);
  }, []);

  async function signOut() {
    await supabase?.auth.signOut();
    router.replace("/");
  }

  return (
    <main className="ios-groups-page min-h-screen bg-[var(--color-canvas)] text-[var(--color-ink)]">
      <GroupHeader href="/" onSignOut={signOut} />
      <GroupPickerDrawer standalone currentGroupID={currentGroupID} />
    </main>
  );
}
