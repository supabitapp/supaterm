# Fleet

Fleet connects all your computers and devices without an account. Pair a device once and it sees every computer in your Fleet, including computers you add later. Fleet is in Labs: turn it on in **Settings → Labs → Fleet**.

Every member of a Fleet holds full access to every Fleet computer, the same access you have at the computer itself. Add only computers and devices you own. To give someone access to one machine, pair them in **Sharing & access** instead.

## Start a Fleet

Turning Fleet on adds the computers you already reach with full access: the computer you are using starts the Fleet and the others join it. Fleet computers reach each other through the [Encrypted Relay](./remote-access.md#pair-through-the-encrypted-relay), so keep it on.

To add a device, open **Settings → Fleet** and choose **Add device**. The first time, this also starts your Fleet. Supaterm shows a QR code and four words that work once and expire after five minutes.

- **Another computer**: In Supaterm on that computer, open **Settings → Fleet**, choose **Join a Fleet**, and enter the four words or paste the link.
- **Phone**: In the mobile app, open **Fleet**, choose **Join a Fleet**, and scan the QR code or enter the four words. Scanning a Fleet QR code in **Connect an environment** works too.
- **Server**: Run `supaterm fleet join` on the server and type the four words when asked. `supaterm fleet invite` creates an invitation from a server, and `supaterm fleet` lists the members.

A computer belongs to one Fleet at a time. To move it to another Fleet, leave the first one.

## Work across your Fleet

Each Fleet computer appears on every Fleet device, under its own name, as soon as the device can reach it. Agents on one Fleet computer can work on another with your approval: each request to act there asks you first.

## Remove a device

Choose **Remove** next to a device or computer in **Settings → Fleet**. Removing a device ends its access to each Fleet computer as that computer hears about it. A computer that is asleep or offline learns about the removal when it next reaches another member, and until then **Settings → Fleet** shows which computers it is waiting for. Work a removed device already started keeps running.

To take a computer out of the Fleet, choose **Leave Fleet** on it, or run `supaterm fleet leave`. Its projects and files stay where they are. A removed or departed computer can join again with a new invitation.
