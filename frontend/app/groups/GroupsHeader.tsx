"use client";

import { useParams, useRouter } from "next/navigation";
import GroupHeader from "../../components/GroupHeader";
import { supabase } from "../../lib/supabase";

export default function GroupsHeader() {
  const { id } = useParams<{ id?: string }>();
  const router = useRouter();

  async function signOut() {
    await supabase?.auth.signOut();
    router.replace("/");
  }

  return <GroupHeader href={id ? `/groups?current=${encodeURIComponent(id)}` : "/"} onSignOut={signOut} />;
}
