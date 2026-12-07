import Image from "next/image";
import type { ReactNode } from "react";
import styles from "../app/landing.module.css";

export default function LandingShell({
  children,
  portrait = "signin",
  titleId,
  artwork,
  brandHref = "/",
  interaction,
  navigation,
  renderArtwork,
}: {
  children: ReactNode;
  portrait?: "signin" | "invite" | "hidden";
  titleId?: string;
  artwork?: { image: string; width: number; height: number };
  brandHref?: string;
  navigation?: ReactNode;
  renderArtwork?: (image: ReactNode) => ReactNode;
  interaction?: React.HTMLAttributes<HTMLElement>;
}) {
  const invite = portrait === "invite";
  const image = portrait === "hidden" ? null : (
    <Image
      src={artwork?.image ?? (invite ? "/pickmedone.png" : "/pickme.png")}
      width={artwork?.width ?? (invite ? 1314 : 1095)}
      height={artwork?.height ?? (invite ? 1197 : 1365)}
      sizes={invite ? "(max-width: 599px) 100vw, 640px" : "(max-width: 599px) 100vw, min(88vw, 44svh, 640px)"}
      alt=""
    />
  );

  return (
    <main {...interaction} className={styles.page} data-welcome={navigation ? "" : undefined}>
      {navigation}
      <section className={styles.hero} aria-labelledby={titleId}>
        <a className="brand" href={brandHref} aria-label="pickME">pick<span>ME</span></a>
        {children}
      </section>
      <div className={styles.portrait} data-portrait={portrait} key={renderArtwork ? portrait : artwork?.image ?? portrait}>
        {renderArtwork ? renderArtwork(image) : image}
      </div>
    </main>
  );
}
