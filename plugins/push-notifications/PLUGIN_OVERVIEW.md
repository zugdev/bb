Get notified when an agent asks a question, finishes a turn, or stops on an error. Plugins and the CLI can send their own. Choose mobile, web, and desktop delivery independently in Settings → Push notifications.

## Delivery

Mobile devices get Expo push messages even when the app is closed. Browsers and the desktop app get system notifications over bb's live connection while a tab or window is open; web delivery needs HTTPS (or localhost) and notification permission. Mobile WebViews use mobile push only.

A thread notifies only the device that started or last messaged it; a child inherits its parent's device. A browser or desktop app qualifies with permission, its channel on and a check-in within 5 minutes; a phone by its push subscription. Otherwise, as for CLI, SDK or plugin threads, web and desktop are notified, plus the phone if `activeDeviceFirst` is on. `notifications.send` reaches all devices as iOS time-sensitive.

Each thread has a level: `all` (questions, approvals, errors, finished turns), `input-only` (no finished turns), or `muted`. A thread uses its own level, else `childLevel` if it has a parent, else `defaultLevel`; every ancestor's own level caps it. Muting a parent mutes its subtree; a parent never makes workers louder. The level applies on top of the suppressions below.

Click a notification to open its thread, or bb when it has none; in the desktop app the click also restores and focuses the window. A thread open in a visible, focused window or tab is not notified. With **Notify the device you're using first** on, the kind of device used in the last two minutes is notified at once and the others 90 seconds later if the thread is still unread; if none confirms receipt within 5 seconds, all are notified. Events arriving together are combined, pending questions first. Read, archived, deleted, and hidden threads are suppressed. Tabs of the same origin deduplicate delivery. Reading a thread on any client clears its delivered notifications everywhere.

## Thread menu

Every thread menu has a **Notifications** entry for unarchived threads: Default, All activity, Needs input only, Muted. It shows the current level, Default names its fallback, and a footnote says when a parent limits it. Thread plugin metadata stores only the thread's own level, `{ "notifications": { "own" } }`; limits come from the parent chain.

## Settings

- `mobileEnabled` / **Mobile notifications**: send to registered phones and tablets. Default: true.
- `webEnabled` / **Web notifications**: notify connected browsers with permission. Default: true.
- `desktopEnabled` / **Desktop notifications**: notify running desktop clients. Default: true.
- `activeDeviceFirst` / **Notify the device you're using first**: notify the device in use first, the others after 90 seconds if still unread. Default: false.
- `defaultLevel` / **Default notifications**: `all`, `input-only`, or `muted`, for threads you haven't set. Default: `all`.
- `childLevel` / **Child thread notifications**: `inherit` (same as `defaultLevel`), `all`, `input-only`, or `muted`. Default: `input-only`.
- `expoPushUrl` / **Expo push relay URL**: mobile relay endpoint, default `https://exp.host/--/api/v2/push/send`. Devices Expo reports unregistered are removed.

Channel switches apply to this server and save immediately. Browser permission is granted per device with **Allow notifications**. **Send test notification** confirms broadcast, not OS display.

## CLI and SDK

`bb push-notifications` manages mobile devices, shows status, sends and tests notifications, and reads or sets a thread's level; `bb plugin config push-notifications` changes the settings above. The bundled `push-notifications` skill documents every command and RPC method. `send --device <id>` notifies one device from `devices`. Plugins and agents send with the `notifications.send` RPC; `bb plugin rpc inspect push-notifications notifications.send` prints its schemas. Permission requests need a click in the target client.
