import { Leaderboard } from "@/components/Leaderboard";
import type { Metadata } from "next";

type LeaderboardProps = { searchParams: Promise<{ scope?: string | string[] }> };

export async function generateMetadata({ searchParams }: LeaderboardProps): Promise<Metadata> {
  const filtered = Object.keys(await searchParams).length > 0;
  return {
    title: "Leaderboard | Cambio",
    robots: filtered ? { index: false, follow: false } : undefined,
  };
}

export default async function LeaderboardPage({ searchParams }: LeaderboardProps) {
  const { scope } = await searchParams;
  return <Leaderboard initialScope={scope === "all" || scope === "friends" ? scope : null} />;
}
