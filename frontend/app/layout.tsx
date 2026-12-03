import type { Metadata } from "next";
import "./styles.css";
import "./group-ui.css";
import "./loading.css";
import "./logo.css";
import ToastViewport from "../components/ToastViewport";

export const metadata: Metadata = {
  title: "pickME — Event photos together",
  description: "Your event photos, together.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <div className="app-shell">
          {children}
        </div>
        <ToastViewport />
      </body>
    </html>
  );
}
