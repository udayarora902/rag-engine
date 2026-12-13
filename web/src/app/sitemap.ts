import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "http://127.0.0.1:4400";
  return ["", "/ask", "/documents", "/evals"].map((p) => ({
    url: `${site}${p}`,
  }));
}
