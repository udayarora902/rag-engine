import type { Metadata } from "next";
import { EvalsView } from "@/components/EvalsView";
import { loadRuns } from "@/lib/evals";

export const metadata: Metadata = {
  alternates: { canonical: "/evals" },
  title: "Evals",
  description:
    "How often each retriever finds the section that answers a question, measured on labelled questions over the Node.js docs.",
};

export default async function EvalsPage() {
  const runs = await loadRuns();
  return <EvalsView runs={runs} />;
}
