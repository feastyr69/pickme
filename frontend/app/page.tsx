import AnimatedEmphasis from "../components/AnimatedEmphasis";
import Link from "next/link";
import LandingShell from "../components/LandingShell";
import SignedInRedirect from "../components/SignedInRedirect";
import styles from "./landing.module.css";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;

  return (
    <LandingShell titleId="landing-title">
      <SignedInRedirect />
      <h1 id="landing-title">One event. Everyone’s photos.</h1>
      <p className={styles.description}>
        Bring everyone’s event photos into <AnimatedEmphasis>one shared album</AnimatedEmphasis>.
        Invite your group to add their shots,
        <AnimatedEmphasis>find photos by face</AnimatedEmphasis>, and download the originals at{" "}
        <AnimatedEmphasis>full resolution</AnimatedEmphasis>.
      </p>
      <Link
        className={`primary-button ${styles.onboardingPrimary}`}
        href={{ pathname: "/welcome", query: typeof next === "string" ? { next } : {} }}
      >
        Begin <span aria-hidden="true">→</span>
      </Link>
    </LandingShell>
  );
}
