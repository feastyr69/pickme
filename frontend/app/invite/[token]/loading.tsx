import LandingShell from "../../../components/LandingShell";
import { LoadingLabel } from "../../../components/Loading";

export default function Loading() {
  return (
    <LandingShell titleId="invite-title" portrait="invite">
      <p id="invite-title" role="status"><LoadingLabel>Loading invitation…</LoadingLabel></p>
    </LandingShell>
  );
}
