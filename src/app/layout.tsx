import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Source_Serif_4 } from "next/font/google";
import { ThemeProvider } from "next-themes";
import "highlight.js/styles/github-dark.min.css";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";
import { PwaRegister } from "@/components/agent/PwaRegister";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Serif display face for the hero / wordmark moments (exposed as
// font-serif-display via @theme in globals.css).
const sourceSerifDisplay = Source_Serif_4({
  variable: "--font-source-serif-4",
  subsets: ["latin"],
  weight: "600",
});

export const metadata: Metadata = {
  title: "K K Cloud — AI Website Builder",
  description:
    "The AI website builder: describe a site, watch it get built, publish it live. Free models, instant hosting, real code.",
  manifest: "/manifest.webmanifest",
  applicationName: "K K Cloud",
  authors: [{ name: "Chauhan Muzammil" }],
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "K K Cloud",
  },
  icons: {
    icon: [
      { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/logo.png", type: "image/png" },
    ],
    apple: "/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fafafa" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0b" },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} ${sourceSerifDisplay.variable} antialiased bg-background text-foreground`}
      >
        <ThemeProvider
          attribute="class"
          defaultTheme="light"
          enableSystem
          disableTransitionOnChange
        >
          {children}
          <Toaster position="bottom-right" richColors closeButton />
          <PwaRegister />
        </ThemeProvider>
      </body>
    </html>
  );
}
