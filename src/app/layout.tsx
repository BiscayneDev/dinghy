import { LINK_VIDEO } from '@/lib/brand/link-video'
import type { Metadata, Viewport } from "next"
import { dmMono, fraunces, schibsted } from "./fonts"
import "./globals.css"

const SITE_URL = "https://www.getdinghy.sh"
const TITLE = "Dinghy · Your personal assistant, one text away"
const DESCRIPTION = "Text Dinghy in iMessage to plan your day, find an email or set a reminder. Pair with Dock to manage your company on the go."

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#060B1A",
}

export const metadata: Metadata = {
  title: {
    default: TITLE,
    template: "%s · Dinghy",
  },
  description: DESCRIPTION,
  applicationName: "Dinghy",
  authors: [{ name: "Dinghy" }],
  creator: "Dinghy",
  keywords: [
    "AI assistant",
    "iMessage agent",
    "founder assistant",
    "email automation",
    "calendar management",
    "GitHub integration",
    "generative UI",
    "crypto wallet",
  ],
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icon-32.png", type: "image/png", sizes: "32x32" },
      { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
    ],
    apple: { url: "/apple-touch-icon.png", sizes: "180x180" },
  },
  manifest: "/manifest.json",
  openGraph: {
    type: "website",
    url: SITE_URL,
    title: TITLE,
    description: DESCRIPTION,
    siteName: "Dinghy",
    images: [
      {
        url: `${SITE_URL}/api/og?v=2`,
        width: 1200,
        height: 630,
        alt: "Dinghy · Your personal assistant, one text away",
        type: "image/png",
      },
    ],
    videos: [{ ...LINK_VIDEO, secureUrl: LINK_VIDEO.url }],
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    images: [`${SITE_URL}/api/og?v=2`],
  },
  robots: {
    index: true,
    follow: true,
  },
  metadataBase: new URL(SITE_URL),
  alternates: {
    canonical: "/",
  },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en">
      <body
        className={`${fraunces.variable} ${schibsted.variable} ${dmMono.variable} antialiased min-h-screen`}
      >
        {children}
      </body>
    </html>
  )
}
