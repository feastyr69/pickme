import Image from "next/image";
import type { ReactNode } from "react";
import styles from "../app/landing.module.css";

export default function LandingShell({
  children,
  portrait = "signin",
  titleId,
}: {
  children: ReactNode;
  portrait?: "signin" | "invite" | "hidden";
  titleId?: string;
}) {
  const invite = portrait === "invite";

  return (
    <main className={styles.page}>
      <section className={styles.hero} aria-labelledby={titleId}>
        <a className="brand" href="/" aria-label="pickME">pick<span>ME</span></a>
        {children}
      </section>
      <div className={styles.portrait} data-portrait={portrait} key={portrait}>
        {portrait !== "hidden" && (
          <Image
            src={invite ? "/pickmedone.png" : "/pickme.png"}
            width={invite ? 1314 : 1095}
            height={invite ? 1197 : 1365}
            sizes={invite ? "(max-width: 599px) 100vw, 640px" : "(max-width: 599px) 100vw, min(88vw, 44svh, 640px)"}
            alt=""
          />
        )}
      </div>
    </main>
  );
}
