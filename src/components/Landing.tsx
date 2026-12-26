"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { loginHref } from "@/lib/account/navigation";
import { newPlayerAvatar } from "@/lib/avatars";
import { botAvatarId } from "@/lib/bot-identity";
import { api, RequestError } from "@/lib/client/api";
import { useAccountReady } from "@/lib/client/profile";
import { setSessionValue, storeName } from "@/lib/client/session";
import { useSocial } from "@/lib/client/social";
import { useStoredName } from "@/lib/client/useStoredName";
import { storeGuestIdentity, useGuestIdentity } from "@/lib/client/guest";
import { useHydrated } from "@/lib/client/useHydrated";
import { Avatar } from "./Avatar";
import { Hero } from "./Hero";
import { FriendsPanel, Notifications } from "./Friends";
import { AppHeader } from "./AppHeader";
import { RecentTable } from "./RecentTable";
import { Notification } from "./Notification";
import { GuestSetup } from "./GuestPlayer";
import { Button, inputClass, PlayerName } from "./ui";

export function Landing() {
  const router = useRouter();
  const social = useSocial();
  const accountReady = useAccountReady();
  const [name, setName] = useStoredName("Guest");
  const guest = useGuestIdentity();
  const guestAvatarId = newPlayerAvatar(guest?.avatarId);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"create" | "join" | null>(null);
  const [error, setError] = useState<{ mode: "create" | "join"; message: string } | null>(null);
  const profile = social.profile;
  const hydrated = useHydrated();
  const next = code.length === 5 ? `/g/${code}` : "/";
  const rememberGuest = () => { if (!profile) storeGuestIdentity({ name: name.trim(), avatarId: guestAvatarId }); };

  const submit = async (event: FormEvent, mode: "create" | "join") => {
    event.preventDefault();
    if (busy) return;
    setBusy(mode); setError(null);
    try {
      const seat = mode === "create" ? await api.create(name, guestAvatarId) : await api.join(code, name, guestAvatarId);
      if (profile) storeName(name.trim()); else rememberGuest();
      setSessionValue(seat.code, { playerId: seat.playerId, token: seat.token, name: name.trim() });
      router.push(`/g/${seat.code}`);
    } catch (error) {
      const fallback = mode === "create" ? "Could not open a table right now. Try again." : "Could not join that table. Check the code.";
      setError({ mode, message: error instanceof RequestError ? error.message : fallback });
      setBusy(null);
    }
  };

  const play = (
    <section className={profile ? "grid min-w-0 gap-5 sm:grid-cols-2 md:grid-cols-1 lg:grid-cols-2" : "grid min-w-0 gap-3 sm:grid-cols-2 sm:gap-4"} aria-label="Play Cambio">
      {/* A saved account already knows its layout; a status line here would take a grid cell and shift it. */}
      {profile ? null
        : !accountReady ? <p role="status" className="t-sub text-ink-2 sm:col-span-2">Checking your account</p>
          : <div className="min-w-0 sm:col-span-2"><GuestSetup name={name} onNameChange={setName} disabled={!!busy} next={next} /></div>}
      <form onSubmit={(event) => void submit(event, "create")} className="flex min-w-0 flex-col gap-3 rounded-panel bg-surface p-4 hairline sm:gap-4 sm:p-5" aria-label="New table">
        <div>
          <h2 className="t-headline">New table</h2>
          <p className="t-sub mt-1 text-ink-2">Play solo or invite friends. Bots fill open seats.</p>
        </div>
        <SeatPreview identity={profile ? profile.id : name || "Guest"} avatarId={profile ? profile.avatarId : guestAvatarId} name={name} />
        {error?.mode === "create" ? <Notification title="New table" tone="bad" onDismiss={() => setError(null)}>{error.message}</Notification> : null}
        <Button type="submit" variant="primary" className="mt-auto max-sm:h-11 sm:self-start" disabled={(!accountReady && !profile) || !!busy || !name.trim()}>
          {busy === "create" ? "Opening" : "Open a table"}
        </Button>
      </form>
      <form onSubmit={(event) => void submit(event, "join")} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-3 rounded-panel bg-surface p-4 hairline sm:flex sm:flex-col sm:items-stretch sm:gap-4 sm:p-5" aria-label="Join with code">
        <div className="col-span-2">
          <h2 className="t-headline">Join with code</h2>
          <p className="t-sub mt-1 hidden text-ink-2 sm:block">Enter the five characters your host shared.</p>
        </div>
        <label className="min-w-0">
          <span className="t-sub mb-1.5 block font-medium text-ink-2 max-sm:sr-only">Table code</span>
          {/* Large and spaced like the code on the host's screen; the leading pad balances the trailing tracking. */}
          <input className={`${inputClass} tnum pl-[calc(0.875rem+0.25em)]! text-center text-[18px]! font-medium tracking-[0.25em] sm:h-14! sm:pl-[calc(0.875rem+0.4em)]! sm:text-[26px]! sm:tracking-[0.4em]`} value={code} onChange={(event) => { setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 5)); setError(null); }} placeholder="ABCDE" minLength={5} maxLength={5} autoCapitalize="characters" spellCheck={false} autoComplete="off" required disabled={!!busy} />
        </label>
        {error?.mode === "join" ? <Notification title="Join table" tone="bad" onDismiss={() => setError(null)}>{error.message}</Notification> : null}
        <Button type="submit" variant="secondary" className="mt-auto max-sm:h-11 sm:self-start" disabled={(!accountReady && !profile) || !!busy || !name.trim() || code.length !== 5}>
          {busy === "join" ? "Joining" : "Join table"}
        </Button>
      </form>
      {accountReady && !profile ? <p className="t-sub text-ink-2 sm:col-span-2 sm:text-center">No account needed to play. <Link href={loginHref(next, "register")} onClick={rememberGuest} className="font-medium text-ink hover:text-ink-2">Create an account to keep your profile and stats</Link></p> : null}
    </section>
  );

  return (
    <main className="site-shell max-[390px]:px-3!">
      <AppHeader active="tables" loginNext={next} onLogin={rememberGuest} />
      <RecentTable />
      <Hero>
        <p className="t-body mt-2 text-ink-2">Remember your cards. Lowest score wins.</p>
      </Hero>
      {profile ? (
        <div className="grid items-start gap-6 md:grid-cols-[minmax(0,1fr)_300px] lg:grid-cols-[minmax(0,1fr)_340px] xl:gap-8">
          {play}
          <FriendsPanel social={social} />
        </div>
      ) : (
        <div data-guest-view data-prehydration={hydrated ? undefined : ""} className="mx-auto w-full max-w-[880px]">
          {play}
        </div>
      )}
      <Notifications social={social} />
    </main>
  );
}

const HOUSE_BOTS = ["Cameron", "Camila", "Cami"] as const;

/** The four seats a new table opens with: you, and the house bots keeping the rest warm for your friends. */
function SeatPreview({ identity, avatarId, name }: { identity: string; avatarId?: number | null; name: string }) {
  return (
    <div className="max-sm:[@media(max-height:800px)]:hidden">
      <ul className="grid grid-cols-4 gap-2" aria-label="Seats at a new table">
        <li className="flex min-w-0 flex-col items-center gap-1.5 rounded-xl bg-surface-2 px-1 pt-3 pb-2.5">
          <Avatar identity={identity} avatarId={avatarId} size={36} />
          <span className="t-footnote w-full truncate text-center font-medium text-ink" title={name.trim() || "You"}>{name.trim() || "You"}</span>
        </li>
        {HOUSE_BOTS.map((bot) => (
          <li key={bot} className="flex min-w-0 flex-col items-center gap-1.5 rounded-xl bg-surface-2 px-1 pt-3 pb-2.5">
            <Avatar identity={bot} avatarId={botAvatarId(bot)} size={36} />
            <span className="t-footnote w-full truncate text-center text-ink-2"><PlayerName name={bot} isBot /></span>
          </li>
        ))}
      </ul>
    </div>
  );
}
