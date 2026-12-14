import type { ActivityUpdate } from "./providers";

export type Member =
  | { phase: "pending"; until: number }
  | {
      phase: "live";
      until: number;
      update: ActivityUpdate;
      armedUntil?: number;
      staleAt?: number;
      attention?: boolean;
    }
  | { phase: "ended" };

export interface ActivityCard {
  channel: string;
  token: string;
  members: Record<string, Member>;
  lastSent?: number;
  sweep?: { attempts: number; at: number };
}

export type LiveOperation = {
  phase: "update" | "end";
  attention: boolean;
  eventId: string;
  ciphertext: string;
};

const maxCardUpdates = 5;
const armedLifetime = 120;
const liveLifetime = 600;
const attentionLifetime = 86_400;
const sweepRetry = 30;
const sweepAttempts = 3;

/** A host's update or end. Within a Send's grace an end keeps the card armed instead. */
export function applyLive(card: ActivityCard, sender: string, op: LiveOperation, now: number) {
  const prior = card.members[sender];
  if (op.phase === "end" && prior?.phase === "pending") return card;
  const armedUntil =
    prior?.phase === "live"
      ? prior.armedUntil
      : prior?.phase === "pending"
        ? prior.until
        : undefined;
  const armed = armedUntil !== undefined && armedUntil > now;
  const member: Member =
    op.phase === "end"
      ? armed
        ? { phase: "pending", until: armedUntil }
        : { phase: "ended" }
      : {
          phase: "live",
          until: now + (op.attention ? attentionLifetime : liveLifetime),
          staleAt: now + liveLifetime,
          update: { eventId: op.eventId, ciphertext: op.ciphertext },
          ...(op.attention ? { attention: true } : {}),
          ...(armed ? { armedUntil } : {}),
        };
  return { ...card, members: { ...card.members, [sender]: member } };
}

/** A phone binding a host. Only a Send (`arm`) restarts the grace of a member it already has. */
export function applyBind(card: ActivityCard, grant: string, arm: boolean, now: number) {
  const member = card.members[grant];
  const armedUntil = now + armedLifetime;
  const next: Member | undefined =
    !member || (arm && member.phase !== "live")
      ? { phase: "pending", until: armedUntil }
      : arm && member.phase === "live"
        ? { ...member, armedUntil }
        : undefined;
  return next ? { ...card, members: { ...card.members, [grant]: next } } : card;
}

/** Ends members that stopped renewing and says whether the card needs a push now. */
export function expireMembers(card: ActivityCard, now: number) {
  const members = { ...card.members };
  let removedLive = false;
  for (const [grant, member] of Object.entries(members)) {
    if (member.phase !== "ended" && member.until <= now) {
      members[grant] = { phase: "ended" };
      removedLive ||= member.phase === "live";
    }
  }
  const next = { ...card, members };
  const due = card.sweep ? card.sweep.at <= now : removedLive || isEmpty(next, now);
  return { card: next, due };
}

function isEmpty(card: ActivityCard, now: number) {
  return Object.values(card.members).every(
    (member) => member.phase === "ended" || member.until <= now,
  );
}

/** Ranks hosts waiting on the user first, then the most recently renewed. */
export function cardPayload(card: ActivityCard, now: number) {
  const members = Object.values(card.members).filter(
    (member) => member.phase !== "ended" && member.until > now,
  );
  const freshness = (member: Extract<Member, { phase: "live" }>) => member.staleAt ?? member.until;
  const updates = members
    .flatMap((member) => (member.phase === "live" ? [member] : []))
    .sort(
      (a, b) =>
        Number(b.attention ?? false) - Number(a.attention ?? false) || freshness(b) - freshness(a),
    );
  if (!updates.length && members.length) return null;
  const shown = updates.slice(0, maxCardUpdates);
  const fresh = shown.map(freshness).filter((at) => at > now);
  return {
    channel: card.channel,
    phase: updates.length ? ("update" as const) : ("end" as const),
    updates: shown.map((member) => member.update),
    more: updates.length > maxCardUpdates,
    staleAt: fresh.length ? Math.min(...fresh) : now,
  };
}

export function startSweep(card: ActivityCard, now: number): ActivityCard {
  return { ...card, sweep: { attempts: (card.sweep?.attempts ?? 0) + 1, at: now + sweepRetry } };
}

/**
 * The card after a push outcome: gone once dismissed or unreachable, otherwise kept with a
 * pending retry while attempts remain.
 */
export function settleCard(
  card: ActivityCard,
  result: "accepted" | "unregistered" | "retry" | "invalid" | "unauthorized",
  now: number,
): ActivityCard | undefined {
  if (result === "unregistered") return undefined;
  const { sweep, ...settled } = card;
  if (result === "accepted") return isEmpty(card, now) ? undefined : settled;
  const attempts = sweep?.attempts ?? 0;
  if (result !== "retry" || attempts >= sweepAttempts)
    return isEmpty(card, now) ? undefined : settled;
  return { ...settled, sweep: { attempts, at: now + sweepRetry } };
}
