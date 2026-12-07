"use client";

import { useEffect, useState, type CSSProperties } from "react";
import styles from "../app/landing.module.css";

export default function ReadingSweep({ text }: { text: string }) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  const tokens = text.match(/\*[^*]+\*|[^\s*]+|\s+/g) ?? [];
  const wordCount = text.replaceAll("*", "").trim().split(/\s+/).length;
  let position = 0;

  return (
    <span className={styles.readingSweep} data-ready={ready || undefined}>
      {tokens.map((token, index) => {
        if (/^\s+$/.test(token)) return token;
        const delay = {
          "--reading-delay": `${1400 + (position / wordCount) * 2000}ms`,
        } as CSSProperties;
        const emphasized = token.startsWith("*");
        const word = emphasized ? token.slice(1, -1) : token;
        position += word.split(/\s+/).length;
        return emphasized ? (
          <strong className={styles.emphasis} key={index} style={delay}>
            {word}
            <span aria-hidden="true">{word}</span>
          </strong>
        ) : (
          <span className={styles.readingWord} key={index} style={delay}>
            {word}
          </span>
        );
      })}
    </span>
  );
}
