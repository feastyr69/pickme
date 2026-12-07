"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { forwardRef, useEffect, useRef, type ComponentProps } from "react";

const OnboardingLink = forwardRef<
  HTMLAnchorElement,
  ComponentProps<typeof Link> & {
    href: string;
    animateExit?: boolean;
  }
>(function OnboardingLink({ href, animateExit = true, onClick, ...props }, ref) {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  return (
    <Link
      {...props}
      href={href}
      ref={ref}
      onClick={(event) => {
        onClick?.(event);
        if (
          !animateExit ||
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          event.shiftKey
        )
          return;
        const page = event.currentTarget.closest("main");
        if (!page) return;
        event.preventDefault();
        if (timer.current !== null) return;
        page.dataset.onboardingExit = "";
        const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
        timer.current = setTimeout(
          () => {
            router.push(href);
            timer.current = null;
          },
          reduced ? 120 : 400,
        );
      }}
    />
  );
});

export default OnboardingLink;
