import "./globals.css";
import { AuthProvider } from "@/lib/auth/providers";
import { Analytics } from "@vercel/analytics/next";
import Script from "next/script";

export const metadata = {
  metadataBase: new URL("https://shortforge.gokul.software"),
  title: "ShortForge — Autonomous AI Video Factory",
  description: "Generate broadcast-grade vertical Shorts in seconds with distributed rendering and physical quality verification.",
  openGraph: {
    title: "ShortForge — Autonomous AI Video Factory",
    description: "Generate broadcast-grade vertical Shorts in seconds with distributed rendering and physical quality verification.",
    url: "https://shortforge.gokul.software",
    siteName: "ShortForge",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "ShortForge — Autonomous AI Video Factory",
    description: "Generate broadcast-grade vertical Shorts in seconds with distributed rendering and physical quality verification.",
  },
  icons: {
    icon: [
      {
        url: "/favicon-black.png",
        media: "(prefers-color-scheme: light)",
      },
      {
        url: "/favicon-white.png",
        media: "(prefers-color-scheme: dark)",
      },
    ],
    shortcut: "/favicon-black.png",
    apple: "/favicon-black.png",
  },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className="dark" data-theme="dark" data-deploy-target={process.env.VERCEL ? "serverless" : "box1"} suppressHydrationWarning>
      <head>
        <link rel="icon" href="/favicon-black.png" media="(prefers-color-scheme: light)" />
        <link rel="icon" href="/favicon-white.png" media="(prefers-color-scheme: dark)" />
        <Script
          id="theme-favicon-resolver"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{
            __html: `
              try {
                var stored = JSON.parse(localStorage.getItem('shortfactory-theme-preference') || '{}');
                var theme = stored.state && stored.state.theme ? stored.state.theme : 'dark';
                var isDark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
                var resolvedFavicon = isDark ? '/favicon-white.png' : '/favicon-black.png';
                var links = document.querySelectorAll("link[rel*='icon']");
                links.forEach(function(l) { l.removeAttribute('media'); l.href = resolvedFavicon; });
              } catch(e) {}
            `,
          }}
        />
      </head>
      <body className="bg-[#f5f5f7] dark:bg-zinc-950 text-[#1d1d1f] dark:text-zinc-50 font-body-base antialiased min-h-screen w-full selection:bg-[#0071e3]/20" suppressHydrationWarning>
        <AuthProvider>
          {children}
        </AuthProvider>
        <Analytics />
      </body>
    </html>
  );
}
