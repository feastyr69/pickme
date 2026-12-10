import type { Metadata } from "next";
import "./styles.css";
import "./group-ui.css";
import "./loading.css";
import { SlowServerProvider } from "../components/SlowServerNotice";
import ToastViewport from "../components/ToastViewport";
import { AppStartup } from "../components/AppStartup";
import { Analytics } from "@vercel/analytics/next"

export const metadata: Metadata = {
  title: "pickME | Share photos with friends",
  description: "Your event photos, together.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <AppStartup>
          <SlowServerProvider>
            <div className="app-shell">{children}</div>
            <ToastViewport />
          </SlowServerProvider>
        </AppStartup>
        <Analytics />
      </body>
    </html>
  );
}
