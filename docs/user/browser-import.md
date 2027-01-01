# Import browser sessions

Import cookies from another browser into the desktop app's preview browser so you can reuse its signed-in sessions.

## Import a profile

1. Close the source browser.
2. Open **Settings → Browser → Browser profiles → Add profile** and choose a browser under **Import from**.
3. Allow any operating-system keyring unlock prompt.

This is a one-time copy, and some sites may still ask you to sign in again. Agents can use these sessions, so check [Agent browser access](./browser.md#agent-browser-access) first.

## Platform notes

- **macOS (Safari)**: needs Full Disk Access. Choose **Allow**, turn Supaterm on in System Settings, and **Continue** becomes available once access is detected. If macOS asks you to quit and reopen Supaterm, reopen the import wizard afterward. You can revoke Full Disk Access once the import is done.
- **Windows**: supports Firefox, Zen, and Helium profiles that use standard profile encryption. Other Chromium-based browsers use app-bound encryption and cannot be imported.
- Partitioned cookies are skipped on all platforms. Administrators can disable cookie import with [managed policy](./managed-policy.md#other-capabilities).

## Restore Full Disk Access for the Mac app

If you granted Full Disk Access to Supaterm before 27.1.1, imports can stop working after the 27.1.8 update even when the switch is on. Turning it off and back on or reopening the app won't restore access.

Wait until no local agent or terminal in the desktop app needs access to protected folders.

1. Open **System Settings → Privacy & Security → Full Disk Access**.
2. Select **Supaterm**, click **−**, and confirm removal.
3. Click **+**, choose **Supaterm** in Applications, and allow access.

Retry the import. You don't need to restart Supaterm.

The [background service](./background-service.md#restore-full-disk-access-on-macos) has its own Full Disk Access entry.
