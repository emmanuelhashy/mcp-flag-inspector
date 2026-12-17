import type { Metadata } from "next";
import type { ReactNode } from "react";

import "./globals.css";

export const metadata: Metadata = {
  title: "Relay · Control plane",
  description:
    "Feature flags, incident runbooks and an audit log, served by an MCP endpoint.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  // Extensions such as Grammarly add attributes before React loads.
  return (
    <html lang="en" suppressHydrationWarning>
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
