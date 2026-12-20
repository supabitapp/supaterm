# Terminal runtime

The environment server owns PTYs, session lifetime, and retained output. Every
client, including the desktop renderer, attaches through the environment connection.
This lets clients reconnect or share a running session. Renderer choices stay local
to each client and do not change terminal contracts.

## Output and retention

[Terminal history](../../apps/server/src/terminal/Manager.ts) is incremental.
PTY callbacks append new chunks; live events carry only those chunks. Materializing
or copying full scrollback on every callback makes output cost grow with retained
history, so snapshots and coalesced persistence are the materialization boundaries.
Persistence queues the mutable history buffer and reads its latest value when the
write runs. Clear, restart, and close must drain writes before completing their
lifecycle boundary.

Server history is capped at 5,000 lines and 8 MiB of UTF-8 text per terminal, so a
long unterminated line cannot bypass retention. Eviction removes the oldest output
without splitting Unicode code points; live output is not truncated. Release
discarded chunk references immediately, even if array compaction happens later.
Client buffers have a separate 512 KiB cap. Measure throughput with full scrollback
when changing this path.

Restoration must read only the bounded tail of current or legacy history files,
skip any incomplete UTF-8 prefix, and apply the line limit. Close the read handle
before rewriting the capped file. Reading whole old logs would defeat the memory
bound during startup.

## Renderer ownership

Android, iOS, and web use the same `libghostty-vt` C ABI for terminal behavior. Platform
adapters own drawing and input integration, and React stays out of terminal frames.
The web adapter shares one WebAssembly instance per browser tab while each terminal
owns and frees its own handles. The canonical upstream pin is
[`native/libghostty-vt/VERSION`](../../native/libghostty-vt/VERSION); both native and
web artifacts must be rebuilt when it changes. Web embeds the revision in its build
info so the ABI check can detect drift without a second pin.

Restoring scrollback must not send terminal replies to the current shell. Historical
device queries can otherwise provoke fresh replies that appear as junk at the
prompt. The server strips query/response traffic from retained history, and the
[web renderer](../../apps/web/src/terminal/ghostty/core.ts) detaches its PTY writer
during replay. Preserve both protections when changing retention or renderer code.

## Agent terminals

[`AgentTerminals`](../../apps/server/src/terminal/AgentTerminals.ts) lets a thread's agent drive a
PTY its user also sees. Access lives on the manager session as one value, `private`, `read`,
`handed-off` or `control`, changed only by `nextAgentAccess` in [`Manager.ts`](../../apps/server/src/terminal/Manager.ts).
Agent writes recheck control right before the PTY write, so input a person typed first wins.
Only writes marked `userInput` take control. Web marks keys, IME text and pastes; mouse, wheel,
focus reports and query replies share the same write path and must stay unmarked. Mobile relies
on its native views to mark user input, so a JS bundle running on an older native build never
takes control by accident.

The server reads agent terminals with its own `libghostty-vt` instance from
`@supaterm/terminal-vt`, one per terminal, because WebAssembly memory never shrinks and a shared
instance would keep its peak. It answers terminal queries only while no client renderer is
attached; otherwise shells such as fish stall on startup with nobody to answer. The packed server
inlines the WebAssembly bytes in a lazy chunk, because the standalone executable serves only
`.mjs` assets.
