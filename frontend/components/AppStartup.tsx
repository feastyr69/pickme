"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Spinner } from "./Loading";

const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";
const startupTimeout = 60_000;
const probeTimeout = 25_000;
const retryInterval = 2_000;

function createProbe() {
  let finish!: (ready: boolean) => void;
  const result = new Promise<boolean>((resolve) => { finish = resolve; });
  return { result, finish };
}

const BackendContext = createContext<{
  result: Promise<boolean>;
  unavailable: boolean;
  retry: () => void;
}>({ result: Promise.resolve(true), unavailable: false, retry: () => {} });

export function useBackendReady() {
  const { result } = useContext(BackendContext);
  return useCallback(async () => {
    if (!(await result)) throw new Error("The server is taking longer than expected to start.");
  }, [result]);
}

export function BackendRetry({ className }: { className?: string }) {
  const { unavailable, retry } = useContext(BackendContext);
  if (!unavailable) return null;
  return <button className={className} type="button" onClick={retry}>Try again</button>;
}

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
  const [unavailable, setUnavailable] = useState(false);
  const [startup, setStartup] = useState(createProbe);
  const showLoader = !hydrated && pathname === "/";

  useEffect(() => {
    setHydrated(true);
  }, []);

  useEffect(() => {
    const deadline = performance.now() + startupTimeout;
    let active = true;
    let request: AbortController | undefined;
    let retryTimer: number | undefined;

    function finish(ready: boolean) {
      startup.finish(ready);
      setUnavailable(!ready);
    }

    async function probe() {
      const remaining = deadline - performance.now();
      if (remaining <= 0) {
        finish(false);
        return;
      }

      const controller = new AbortController();
      request = controller;
      const timeout = window.setTimeout(() => controller.abort(), Math.min(remaining, probeTimeout));
      try {
        const response = await fetch(`${api.replace(/\/$/, "")}/health`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!active) return;
        if (response.ok) {
          finish(true);
          return;
        }
      } catch {
        if (!active) return;
      } finally {
        window.clearTimeout(timeout);
      }

      const timeLeft = deadline - performance.now();
      if (timeLeft <= 0) {
        finish(false);
        return;
      }
      retryTimer = window.setTimeout(probe, Math.min(timeLeft, retryInterval));
    }

    void probe();
    return () => {
      active = false;
      request?.abort();
      window.clearTimeout(retryTimer);
    };
  }, [startup]);

  function retry() {
    setUnavailable(false);
    setStartup(createProbe());
  }

  return (
    <BackendContext.Provider value={{ result: startup.result, unavailable, retry }}>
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
    </BackendContext.Provider>
  );
}
