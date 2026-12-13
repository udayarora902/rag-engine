import type { Metadata } from "next";
import { DocumentsView } from "@/components/DocumentsView";

export const metadata: Metadata = {
  alternates: { canonical: "/documents" },
  title: "Documents",
  description:
    "Add a web page or upload Markdown, HTML, PDF or text, and watch it become searchable passages.",
};

export default function DocumentsPage() {
  return <DocumentsView />;
}
