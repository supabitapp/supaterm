# Fleet

A fleet lets a full-access app pair once and reach every computer in it, and lets agents on one of its
computers work on the others. There is no account, no main computer and no new relay. Every computer
in it has the same authority, and the founder can leave.

## Facts, not state

- **Membership is a set of signed records.** [Contracts](../../packages/contracts/src/fleet.ts) define
  one creation, approvals and removals. Nothing stores "who is in" as a value to sync.
  [`decideFleet`](../../packages/shared/src/fleet/membership.ts) works it out from whichever records
  have arrived, so any order and any repeats give every computer and app the same answer.
- **IDs are hashes of what they name.** A record's ID covers its signed text, the fleet's ID is its
  creation record's, and an enrollment's ID covers its key, its computer and the pairing. None of them
  can be reused for something else.
- **Sign and keep the exact text.** A record is stored and forwarded as the string that was signed.
  Encoding it again would break the signature, and an older build could not pass on a field it does
  not know.
- **Only a computer signs records.** An app carries them between computers that are never awake
  together, and signs only its own name and proofs.

## Deciding who is in

- **A removal records what its target had already signed.** Those decisions can stand after the
  sponsor is gone. An unobserved approval needs another sponsor or a new pairing. An unobserved
  removal cannot cut off a third device. Two computers can still remove each other, and a
  computer can always leave.
- **A record waits until its whole chain of support is here.** A removal from an unknown issuer must
  not pause anyone.
- **Nobody picks a winner.** Removals that contradict each other have no right answer, and choosing by
  ID, clock or arrival would reverse a decision people already acted on. The members they touch are
  suspended, and new records can settle it. Everyone else keeps working.
- **Only a departure is final.** `departed` means the member signed its own removal. Anything else,
  `removed` included, can still be overturned by a record that arrives late. So losing access is
  immediate, while deleting an app's saved data for a computer waits for a departure or for the user
  to forget it. An absent row, a timeout or a partial page proves nothing.

## Access

- **A fleet grants ordinary sessions.** Membership is checked when a session is issued, on the computer
  being reached. An app gets a full client session and a computer gets a full-access
  [peer link](./05_remote.md#peer-links) session. Both rows name the enrollment behind them, and
  [`FleetMembership`](../../apps/server/src/fleet/FleetMembership.ts) ends them when it is no longer
  active, again at startup before anything can sign in. Requests pay no extra query.
- **Each proof is for one challenge, one purpose and one computer**
  ([`FleetAccess`](../../apps/server/src/fleet/FleetAccess.ts)). The computer proves itself first,
  because the addresses in a profile are only hints. The caller can bring the records that support it,
  so the computer that approved it can be asleep.
- **Revoking a member on one computer is recorded apart from its sessions.** It would sign in again by
  itself otherwise. "Revoke all others" does the same for every member known there.
- **Nothing else gains fleet access.** Existing links, limited invitations, share links and SSH
  connections stay as they were, and a removal ends only what the fleet granted. A peer link someone
  made by hand keeps its own limits and is used before the fleet's. A client without full access is
  not told of the fleet's computers and cannot read their threads through this one.
- **A lost key is reported, never replaced.** A new key would be a member nobody approved. The
  computer forgets its fleet and joins again, which retires the old enrollment.
- **Changing membership is for people.** Settings and the CLI can do it. This is a deliberate
  exception to [agent reach](./18_client-parity.md#agent-reach): agents get no tool and no scheduled
  task for it, though one with a full-access shell can run the CLI.

## Staying in sync

- Computers push changes to the ones they can reach and compare with one other now and then. Equal
  digests end an exchange after one small request. Pages are limited in bytes, and a page that arrived
  is kept, so an interrupted exchange continues.
- An app holds one subscription per fleet, however many computers it has. Discovered computers are
  saved switched off and open no connection until the user turns one on or opens one of its threads.
- A computer that is out can still hand in records, which prove themselves, but is told nothing.
- Membership never goes to a relay or the home relay directory. It travels inside the connections the
  fleet already has.
- A sleeping computer honors old access until a removal reaches it. Nothing can prevent that without
  a service that is always on.
