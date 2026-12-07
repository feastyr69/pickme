"use client";

import { motion, useReducedMotion } from "framer-motion";
import AnimatedEmphasis from "../../components/AnimatedEmphasis";
import Link from "next/link";
import { useRef, useState } from "react";
import GoogleSignIn from "../../components/GoogleSignIn";
import LandingShell from "../../components/LandingShell";
import SignedInRedirect from "../../components/SignedInRedirect";
import styles from "../landing.module.css";

const screens = [
  {
    title: "What is pickME?",
    copy: (
      <>
        <AnimatedEmphasis>One shared album</AnimatedEmphasis> for everyone’s event photos. See the
        moments you missed and bring home the ones you loved.
      </>
    ),
    image: "/pickmehello.png",
    width: 1277,
    height: 1232,
  },
  {
    title: "Bring everyone’s photos together.",
    copy: (
      <>
        Create a group, <AnimatedEmphasis>share the invite link</AnimatedEmphasis>, and let everyone
        add their shots to the same album.
      </>
    ),
    image: "/pickmedone.png",
    width: 1314,
    height: 1197,
  },
  {
    title: "Find the photos you came for.",
    copy: (
      <>
        Browse photos <AnimatedEmphasis>grouped by face</AnimatedEmphasis>, then download your
        favorites as <AnimatedEmphasis>full-resolution originals</AnimatedEmphasis>.
      </>
    ),
    image: "/pickme.png",
    width: 1095,
    height: 1365,
  },
];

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
      titleId="landing-title"
      artwork={screen}
      navigation={
        <Link
          ref={backLink}
          href={home}
          className={styles.onboardingBack}
          onClick={(event) => {
            if (index === 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
              return;
            event.preventDefault();
            move(-1);
          }}
        >
          <span aria-hidden="true">‹</span> Back
        </Link>
      }
      renderArtwork={(image) => (
        <motion.div
          className={styles.artworkMotion}
          initial={{ opacity: 0, x: reduced ? 0 : direction * 24 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{
            x: { type: "spring", stiffness: 240, damping: 23 },
            opacity: { duration: reduced ? 0.12 : 0.2 },
          }}
        >
          {image}
        </motion.div>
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
      <div key={screen.title}>
        <motion.h1
          id="landing-title"
          initial={{ opacity: 0, x: reduced ? 0 : direction * 16 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{
            x: { type: "spring", stiffness: 330, damping: 34 },
            opacity: { duration: reduced ? 0.12 : 0.18 },
          }}
        >
          {screen.title}
        </motion.h1>
        <motion.p
          className={styles.description}
          initial={{ opacity: 0, x: reduced ? 0 : direction * 9 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{
            x: { type: "spring", stiffness: 300, damping: 31, delay: 0.08 },
            opacity: { duration: reduced ? 0.12 : 0.24, delay: reduced ? 0 : 0.08 },
          }}
        >
          {screen.copy}
        </motion.p>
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
            Continue <span aria-hidden="true">→</span>
          </button>
        )}
      </div>
      <p className={styles.welcomeProgress} role="status">
        {screen.title}
      </p>
    </LandingShell>
  );
}
