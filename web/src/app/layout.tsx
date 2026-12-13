import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { Nav } from "@/components/Nav";
import { grotesk, reading } from "./fonts";
import "./globals.css";

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://127.0.0.1:4400";

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: {
    default: "RAG Engine: answers that show their sources",
    template: "%s | RAG Engine",
  },
  description:
    "Ask questions about your documents and read answers where every claim points at the sentence it came from. Open source: hybrid search, reranking and evals on Postgres.",
  openGraph: {
    type: "website",
    siteName: "RAG Engine",
    images: [
      {
        url: "/og.png",
        width: 1200,
        height: 630,
        alt: "An answer with its cited source highlighted in the margin",
      },
    ],
  },
  twitter: { card: "summary_large_image" },
  alternates: { canonical: "/" },
};

export const viewport: Viewport = { themeColor: "#ECEDE8" };

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${grotesk.variable} ${reading.variable}`}>
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        <header className="frame">
          <Link href="/" className="wordmark">
            <span className="hl-line">RAG Engine</span>
          </Link>
          <Nav />
        </header>
        <main id="main" tabIndex={-1}>
          {children}
        </main>
        <footer className="foot">
          <p>
            Open source on{" "}
            <a href="https://github.com/udayarora902/rag-engine">GitHub</a>.
            Answers come only from the documents you add.
          </p>
        </footer>
      </body>
    </html>
  );
}
