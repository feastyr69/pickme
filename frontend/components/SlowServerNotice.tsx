"use client";

import { useEffect, useState } from "react";

export default function SlowServerNotice() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 3_000);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div role="status">
      {visible && (
        <p className="mb-3 mt-0 text-sm text-[var(--color-muted)]">
          The server may take a few seconds to start on the first visit.
        </p>
      )}
    </div>
  );
}
