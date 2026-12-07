import { ArrowRight } from "lucide-react";
import { RainbowButton } from "@/components/ui/rainbow-button";
import ReadingSweep from "../components/ReadingSweep";
import OnboardingLink from "../components/OnboardingLink";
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
      <h1 id="landing-title">Photo sharing app on Steroids!</h1>
      <p className={styles.description}>
        <ReadingSweep text="Bring everyone’s event photos into *one shared album*. Invite friends to add their shots, *find photos by face*, and download the *full-resolution originals*." />
      </p>
      <RainbowButton asChild>
        <OnboardingLink
          className={styles.onboardingPrimary}
          href={typeof next === "string" ? `/welcome?${new URLSearchParams({ next })}` : "/welcome"}
        >
          Begin <ArrowRight className="rainbow-button-arrow" size={16} aria-hidden="true" />
        </OnboardingLink>
      </RainbowButton>
    </LandingShell>
  );
}
