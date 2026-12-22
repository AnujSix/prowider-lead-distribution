import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { Navbar } from "@/components/Navbar";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Prowider – Lead Generation & Automatic Distribution System",
  description:
    "Production-grade automated lead distribution system built with Next.js, PostgreSQL, Prisma, row-level concurrency locks, real-time SSE updates, and HMAC-verified payment webhooks.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-screen bg-slate-50 font-sans text-slate-900 flex flex-col">
        <Navbar />
        <main className="flex-1">{children}</main>
        <footer className="border-t border-slate-200 bg-white py-5 text-center text-xs text-slate-500">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-2">
            <span>
              Prowider Lead Distribution System • Next.js + PostgreSQL + Prisma
            </span>
            <span className="text-slate-400">
              Atomic Transactions • Persistent Round-Robin • HMAC Webhooks • Live SSE
            </span>
          </div>
        </footer>
      </body>
    </html>
  );
}
