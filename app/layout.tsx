import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Sendit — Climbing Video Analysis",
  description:
    "Upload a climbing video and get pose-tracked move breakdown, hold annotation, and crux analysis.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
