"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Spinner } from "./Loading";

// Keep the first paint independent of the app stylesheet and web fonts.
const criticalStyles = `
  .startup-screen {
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 1.5rem;
    box-sizing: border-box;
    background: #faf9f5;
    color: #22251e;
    text-align: center;
    font: 1rem/1.5 system-ui, sans-serif;
  }
  .startup-screen--initial { position: fixed; inset: 0; z-index: 1000; }
  .startup-screen p { margin: 0.5rem 0; }
  .startup-screen a { color: inherit; }
  .startup-screen .startup-brand {
    display: block;
    margin-bottom: 1rem;
    color: #19332a;
    font: 800 1.7rem/1.2 Manrope, system-ui, sans-serif;
    letter-spacing: -0.08em;
  }
  .brand span {
    background: linear-gradient(105deg, #6aa64c 0%, #b5d3a4 25%, #d0a943 48%, #e89b9e 72%, #df6365 100%);
    background-clip: text;
    color: transparent;
    -webkit-text-fill-color: transparent;
  }
  .startup-spinner { width: 1.75rem; height: 1.75rem; }
  .startup-slow, .startup-reload {
    visibility: hidden;
    animation: startup-reveal 0s 5s forwards;
  }
  .startup-reload { animation-delay: 20s; }
  @keyframes startup-reveal { to { visibility: visible; } }
  @media (prefers-reduced-motion: no-preference) {
    .startup-screen .startup-spinner { animation: startup-spin 0.85s linear infinite; }
  }
  @media (prefers-reduced-motion: reduce) {
    .startup-screen .startup-spinner { animation: none; }
  }
  @keyframes startup-spin { to { transform: rotate(360deg); } }
`;

function StartupStatus({ title, slowMessage }: { title: string; slowMessage: string }) {
  return (
    <div role="status">
      <div className="brand startup-brand" aria-hidden="true">pick<span>ME</span></div>
      <Spinner className="startup-spinner" />
      <p><strong>{title}</strong></p>
      <p className="startup-slow">{slowMessage}</p>
    </div>
  );
}

export function AppStartup({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [hydrated, setHydrated] = useState(false);
  const showLoader = !hydrated && pathname === "/";

  useEffect(() => {
    setHydrated(true);
  }, []);

  return (
    <>
      <style>{criticalStyles}</style>
      {showLoader && (
        <>
          <div className="startup-screen startup-screen--initial" id="initial-startup">
            <div>
              <StartupStatus title="Starting pickME" slowMessage="The first load may take a little longer." />
              <a className="startup-reload" href="">Reload pickME</a>
            </div>
          </div>
          <noscript>
            <style>{"#initial-startup { display: none; }"}</style>
            <div className="startup-screen startup-screen--initial">
              <p>Enable JavaScript to use pickME.</p>
            </div>
          </noscript>
        </>
      )}
      <div inert={showLoader}>{children}</div>
    </>
  );
}
