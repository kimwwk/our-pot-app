import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { ThemeProvider } from "@/components/common/ThemeProvider";
import { SQLiteProvider } from "@/lib/data/contexts/SQLiteContext";
import { AccountProvider } from "@/lib/data/contexts/AccountContext";
import { ChangeSetProvider } from "@/lib/data/contexts/ChangeSetContext";
import { Toaster } from "@/components/ui/sonner";
import "@/lib/utils/debug-logger"; // Initialize debug logger

// The fonts are in the repository, so the app looks the same offline and a build
// downloads nothing. Where they come from and why each has a unicode-range: ./fonts/README.md
const plusJakarta = localFont({
  src: "./fonts/PlusJakartaSans.woff2",
  variable: "--font-jakarta",
  weight: "400 800",
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+000D-02C7, U+02DA, U+02DC-0301, U+0303-0304, U+0308-0309, U+0323, U+1E08-2002, U+2009, U+200B, U+2013-2014, U+2018-2020, U+2022-2026, U+2032-2044, U+20A1-2113, U+2122, U+2191, U+2193, U+2212-2215",
    },
  ],
});

const geistMono = localFont({
  src: "./fonts/GeistMono.woff2",
  variable: "--font-geist-mono",
  weight: "100 900",
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0020-02C8, U+02DA, U+02DC-0301, U+0303-0304, U+0308-0309, U+0323, U+0400-04EF, U+1E20-2020, U+2022-2026, U+2032-2044, U+20AA-20BD, U+2116, U+2122, U+2191, U+2193, U+2212, U+2500-259F, U+A78B-A78C",
    },
  ],
});

// "block": an icon is blank until its font is ready, never its name in letters.
const materialSymbols = localFont({
  src: "./fonts/MaterialSymbolsOutlined.woff2",
  variable: "--font-material-symbols",
  weight: "100 700",
  display: "block",
  adjustFontFallback: false,
});

export const metadata: Metadata = {
  title: "OurPot - Expense Jar",
  description: "Expense tracking with AI agent",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${plusJakarta.variable} ${geistMono.variable} ${materialSymbols.variable} font-sans antialiased`}
      >
        <ThemeProvider
          attribute="class"
          defaultTheme="dark"
          enableSystem
          disableTransitionOnChange
        >
          <SQLiteProvider>
            <AccountProvider>
              <ChangeSetProvider>
                {children}
              </ChangeSetProvider>
            </AccountProvider>
            <Toaster />
          </SQLiteProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
