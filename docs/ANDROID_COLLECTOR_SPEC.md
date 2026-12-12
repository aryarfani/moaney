# Moaney Android collector: spec

Replaces the MacroDroid profile (7-day trial) with a small Kotlin app that forwards bank and e-wallet notifications to the Moaney server. Supersedes "Phase B" in `PERSONAL_FINANCE_SPEC.md` section 6.

## Implementation status as of 12 December 2026

The Android app is implemented in the separate local Git worktree named `moaney-android-collector`. Its `collector/` directory is still uncommitted and is absent from `main`. Run `git worktree list` to locate that checkout, then open `collector/README.md` there for build and pairing instructions.

The 9 November debug build passed all nine JVM tests. Android lint reported zero errors and 13 warnings. The build record confirms APK signature verification. Real-phone checks remain pending, including bank package names, screen-off delivery, offline retries, token replacement and recovery after reboot. Section 7 lists the acceptance criteria.

## 1. Goal and non-goals

**Goal:** when an allowlisted app posts a notification, send its title, text, time and package name to Moaney, reliably, without the user opening anything.

**Non-goals (v1):** parsing on the phone, showing transactions, editing wallets or rules (the PWA does that), Play Store release, iOS, multiple users, SMS capture.

The server already does everything else: security-text drop, ignore keywords, pause, dedupe, parsing, pairing. The app stays dumb on purpose; the only phone-side filter is the allowlist.

## 2. Server contract (exists today, no server change needed)

### Enrol

The owner creates a device token in the PWA (Settings > Sources) or via the owner API: `POST /api/v1/capture/device` with `{ "name": "My phone" }` returns `{ id, name, token }`. The token is shown once; the server stores only its SHA-256. Revoke with `DELETE /api/v1/capture/device/:id`.

The app takes the **server URL** and the **token** (paste, or scan a QR the PWA shows later). No username or password in the app.

### Send

```
POST {server}/api/v1/capture/notifications
Authorization: Bearer <token>
Content-Type: application/json

{ "app": "com.shopee.id", "title": "ShopeePay", "text": "Pembayaran Rp25.000 ...", "postedAt": 1762560000000 }
```

| Field | Rule |
|-------|------|
| `app` | package name, 1-100 chars. Server maps substrings: `gopay`/`gojek`, `bca`, `jago`, `shopee`. Anything else is `400 Unknown app` |
| `title` | optional, max 300 |
| `text` | required, max 2000 (truncate on the phone, never send empty) |
| `postedAt` | optional, epoch ms from `StatusBarNotification.postTime` |

Responses the app must understand:

| Status | Meaning | App action |
|--------|---------|------------|
| 201 | stored | delete from queue |
| 202 | dropped (`security`, `ignored`) or `paused` | delete from queue, not an error |
| 400 | unknown app or bad body | delete, log as failure, do not retry |
| 401 | token revoked or wrong | stop sending, show "re-enrol" state, keep queue |
| 429 | over 60/min per device | retry later with backoff |
| 5xx / network | server or connection | retry with backoff |

The server dedupes an identical `(app, text, postedAt)`, so a retry after a lost response is safe. Always send `postedAt`; without it the server uses its own clock and retries stop being idempotent.

## 3. App behaviour

1. `NotificationListenerService` receives `onNotificationPosted`.
2. Skip if package not in the allowlist, or the notification is a group summary (`FLAG_GROUP_SUMMARY`), or it is ongoing.
3. Build `text` from `EXTRA_BIG_TEXT`, falling back to `EXTRA_TEXT`; `title` from `EXTRA_TITLE`. Skip if both empty.
4. Insert into a local queue (Room or a file; one row per notification) **before** any network call.
5. A worker drains the queue oldest first; retry with exponential backoff (30 s, 1 m, 2 m, up to 30 min), network-constrained `WorkManager` job so it survives process death and reboot.
6. Delete a row on 201/202/400. Drop rows older than 7 days.
7. No OTP filter on the phone: the server already drops those before storing, and the text is sent over TLS only.

### Allowlist (editable in app, defaults)

`com.gojek.gopay`, `com.gojek.app` (verify), `com.bca` (myBCA, verify), `com.jago.digitalBanking`, `com.shopee.id`. Package names must be confirmed on the actual phone (see section 6).

## 4. Screens (one activity)

- **Status:** listener enabled yes/no (button opens the notification-access settings), last send time, queue size, last error.
- **Setup:** server URL, token field, "Send test" button (posts a harmless test and shows the status code).
- **Apps:** checklist of installed apps with the allowlisted ones ticked; search by name.
- **Recent:** last 50 sends with status. Text is shown truncated and cleared after 24 h.

No pause button: pause lives in the PWA (`capture.paused`), so there is one place for it.

## 5. Android constraints that decide the design

- Notification access is a special permission the user grants by hand in Settings; the app cannot request it in a dialog. Show a clear first-run step.
- Battery optimisation kills listener services on many ROMs. First run asks for "unrestricted" battery and shows a one-time hint to enable autostart on Xiaomi, Oppo, Vivo, Samsung "sleeping apps". If the listener disconnects, call `requestRebind()` and show a persistent "not listening" notification.
- Token storage: `EncryptedSharedPreferences` or Android Keystore. Never log the token or notification text.
- Cleartext HTTP is blocked; the server is HTTPS only. Allow only the configured host.
- Min SDK 26. Single dependency set: Kotlin, Jetpack Compose or plain views, WorkManager, OkHttp (or `HttpURLConnection`), Room only if a plain file queue is not enough.
- Distribution: sideloaded debug-signed or self-signed release APK from the GitHub repo. No Play Store, so no listener-permission review.

## 6. Open questions

1. Confirm the real package names for myBCA, Jago and Shopee on the phone (`adb shell pm list packages | grep -i -E "bca|jago|shopee|gojek"`), and update `normaliseApp` if one does not contain the expected substring.
2. Repo layout: new top-level `collector/` in the `moaney` repo (matches the original spec) or a separate repo. Recommend `collector/` in the same repo.
3. QR enrolment: nice to have; needs a PWA screen that shows `{ url, token }` as a QR. Skip until pasting becomes annoying.
4. Notifications posted while the phone is off or the listener is dead are lost; Android does not replay them. Accept for v1.

## 7. Done when

- Posting a real GoPay payment on the phone appears in Review within a minute, with the app closed and the screen off.
- Airplane mode on, pay, airplane mode off: the notification arrives once, no duplicate.
- Revoking the token in the PWA makes the app show the re-enrol state and stop retrying.
- Survives a reboot without opening the app.
