import type { Metadata } from "next";
import Link from "next/link";
import { LiftedSheet } from "@/components/LiftedSheet";
import { Title } from "@/components/Title";

export const metadata: Metadata = { title: "Not found" };

export default function NotFound() {
  return (
    <div className="wrap lost">
      <Title>
        No source for <span className="hl hl-intro">this page</span>.
      </Title>
      <p className="lead">
        The address doesn’t match anything here, and this site never makes
        things up.
      </p>
      <p>
        <Link href="/ask" className="btn">
          Ask a question instead
        </Link>
      </p>
      <div className="lost-sheet">
        <LiftedSheet size="small" missing />
      </div>
    </div>
  );
}
