import type { Metadata } from "next";
import WelcomePresentation from "./WelcomePresentation";

export const metadata: Metadata = { title: "Welcome to pickME" };

export default async function WelcomePage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  return <WelcomePresentation next={typeof next === "string" ? next : undefined} />;
}
