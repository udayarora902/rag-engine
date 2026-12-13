import type { Metadata } from "next";
import { AskView } from "@/components/AskView";

export const metadata: Metadata = {
  title: "Ask",
  description:
    "Ask a question and read an answer where every claim points at the sentence it came from.",
  alternates: { canonical: "/ask" },
};

export default function Ask() {
  return <AskView />;
}
