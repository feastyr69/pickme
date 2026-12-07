import styles from "../app/landing.module.css";

export default function AnimatedEmphasis({ children }: { children: string }) {
  return (
    <strong className={styles.emphasis}>
      {children}
      <span aria-hidden="true">{children}</span>
    </strong>
  );
}
