import type { MetadataRoute } from "next";

// AI training and bulk-scrape crawlers: blocked entirely. Search engines may crawl pages
// but not endless query-string variants (each one is an uncached server render).
const BLOCKED_BOTS = [
  "GPTBot",
  "meta-externalagent",
  "meta-webindexer",
  "FacebookBot",
  "CCBot",
  "ClaudeBot",
  "anthropic-ai",
  "Bytespider",
  "Amazonbot",
  "Applebot-Extended",
  "Google-Extended",
  "cohere-ai",
  "Diffbot",
  "ImagesiftBot",
  "omgili",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: BLOCKED_BOTS, disallow: "/" },
      { userAgent: "*", allow: "/", disallow: ["/api/", "/me", "/login", "/leaderboard?*"] },
    ],
  };
}
