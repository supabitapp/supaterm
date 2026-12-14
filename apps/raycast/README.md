# Supaterm for Raycast

A Root Search widget that lists the Supaterm threads that need input, failed, are working, or finished and not yet marked Done, on this Mac and its linked machines.

## Install

```sh
cd apps/raycast
npm install
npm run dev
```

Stop `npm run dev` once it says the build succeeded; Raycast keeps the extension. Then run **Manage Widgets** in Raycast, add **Supaterm Threads**, select the card and press Enter to sign in. Approve the read-only sign-in with a code from **Settings → Sharing & access → Use in another app (MCP)**.

The widget talks to Supaterm on this Mac by default. Set **Server URL** in the extension's settings to use another machine's `https` address.
