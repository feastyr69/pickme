import GoogleSignIn from "../components/GoogleSignIn";
import LandingShell from "../components/LandingShell";
import SignedInRedirect from "../components/SignedInRedirect";
import styles from "./landing.module.css";

export default function SignInPage() {
  return (
    <LandingShell titleId="landing-title">
      <SignedInRedirect />
      <h1 id="landing-title">Everyone’s event photos, together.</h1>
      <p className={styles.description}>
        Bring everyone’s event photos into one shared album. Invite your group to add their shots,
        find photos by face, and download the originals at full resolution.
      </p>
      <GoogleSignIn />
    </LandingShell>
  );
}
