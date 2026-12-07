"use client";

import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "framer-motion";
import ReadingSweep from "../../components/ReadingSweep";
import OnboardingLink from "../../components/OnboardingLink";
import { useRef, useState, type ReactNode } from "react";
import GoogleSignIn from "../../components/GoogleSignIn";
import LandingShell from "../../components/LandingShell";
import SignedInRedirect from "../../components/SignedInRedirect";
import styles from "../landing.module.css";

const screens = [
  {
    title: "What is pickME?",
    copy: "*One shared album* for everyone’s event photos. See the moments you missed and bring home the ones you loved.",
    image: "/pickmehello.png",
    width: 1277,
    height: 1232,
  },
  {
    title: "Bring everyone’s photos together.",
    copy: "Create a group, *share the invite link*, and let everyone add their shots to the same album.",
    image: "/pickmedone.png",
    width: 1314,
    height: 1197,
  },
  {
    title: "Find the photos you came for.",
    copy: "Browse photos *grouped by face*, then download your favorites as *full-resolution originals*.",
    image: "/pickme.png",
    width: 1095,
    height: 1365,
  },
];

function ScreenMotion({
  artwork,
  direction,
  reduced,
  children,
}: {
  artwork?: boolean;
  direction: number;
  reduced: boolean;
  children: ReactNode;
}) {
  const present = useIsPresent();
  const distance = reduced ? 0 : artwork ? 24 : 16;
  return (
    <motion.div
      className={artwork ? styles.artworkMotion : !present ? styles.copyExit : undefined}
      aria-hidden={!present || undefined}
      custom={direction}
      variants={{
        enter: (step: number) => ({ opacity: 0, x: step * distance }),
        show: { opacity: 1, x: 0 },
        exit: (step: number) => ({ opacity: 0, x: -step * distance }),
      }}
      initial="enter"
      animate="show"
      exit="exit"
      transition={{ duration: reduced ? 0.12 : 0.4, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}

export default function WelcomePresentation({ next }: { next?: string }) {
  const [{ index, direction }, setScreen] = useState({ index: 0, direction: 1 });
  const reduced = useReducedMotion();
  const start = useRef<{ x: number; y: number } | null>(null);
  const backLink = useRef<HTMLAnchorElement>(null);
  const screen = screens[index];
  const last = index === screens.length - 1;
  const home = next === undefined ? "/" : `/?${new URLSearchParams({ next })}`;

  function move(step: number) {
    setScreen((current) => {
      const target = current.index + step;
      return target < 0 || target >= screens.length ? current : { index: target, direction: step };
    });
  }

  return (
    <LandingShell
      titleId="welcome-heading"
      artwork={screen}
      navigation={
        <OnboardingLink
          ref={backLink}
          href={home}
          animateExit={index === 0}
          className={styles.onboardingBack}
          onClick={(event) => {
            if (index === 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
              return;
            event.preventDefault();
            move(-1);
          }}
        >
          Back
        </OnboardingLink>
      }
      renderArtwork={(image) => (
        <AnimatePresence custom={direction}>
          <ScreenMotion key={screen.image} artwork direction={direction} reduced={!!reduced}>
            {image}
          </ScreenMotion>
        </AnimatePresence>
      )}
      brandHref={home}
      interaction={{
        tabIndex: 0,
        onKeyDown(event) {
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            move(event.key === "ArrowLeft" ? -1 : 1);
          }
        },
        onTouchStart(event) {
          const touch = event.touches[0];
          start.current =
            event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
        },
        onTouchCancel() {
          start.current = null;
        },
        onTouchEnd(event) {
          const origin = start.current;
          start.current = null;
          if (!origin) return;
          const touch = event.changedTouches[0];
          const x = touch.clientX - origin.x;
          const y = touch.clientY - origin.y;
          if (Math.abs(x) >= 55 && Math.abs(x) > Math.abs(y) * 1.5) move(x < 0 ? 1 : -1);
        },
      }}
    >
      <SignedInRedirect />
      <div className={styles.copyStage}>
        <AnimatePresence custom={direction}>
          <ScreenMotion key={screen.title} direction={direction} reduced={!!reduced}>
            <h1>{screen.title}</h1>
            <p className={styles.description}>
              <ReadingSweep text={screen.copy} />
            </p>
          </ScreenMotion>
        </AnimatePresence>
      </div>
      <div className={styles.welcomeActions}>
        {last ? (
          <GoogleSignIn />
        ) : (
          <button
            type="button"
            className={`primary-button ${styles.onboardingPrimary}`}
            onClick={(event) => {
              if (index === screens.length - 2 && event.detail === 0) backLink.current?.focus();
              move(1);
            }}
          >
            Continue
          </button>
        )}
      </div>
      <p id="welcome-heading" className={styles.welcomeProgress} role="status">
        {screen.title}
      </p>
    </LandingShell>
  );
}
