# Habitat for iOS

A native shell around the Habitat web client. The server serves the Grafit
theme, the Habitat layout and every feature, so the app always matches the web
version and needs no update when the server changes. Pure Swift, no
dependencies, iOS 16 or later.

What the shell adds:

- A first-launch screen for the server address, checked against the server's
  web manifest. "Sunucuyu değiştir" on the connection error screen returns to it.
- Camera and microphone for calls, without asking again for the member's own
  server. Remote audio and video play inline without a tap.
- Background audio, so a call can keep running while the screen is locked
  (not yet tried on a real device).
- Downloads open the share sheet (Save to Files, Save Image).
- Links to other sites open in Safari; embeds stay in the page.
- The page's own `alert`, `confirm` and `prompt` dialogs.
- The status bar text follows the page's theme colour, so it stays readable in both Grafit palettes.
- On first launch, the Habitat layout and Glyphs are switched on. The web page
  stores these choices per browser, and the app does not change them afterwards.
- No automatic zoom when a text field is focused.

Not there yet: push notifications (WKWebView cannot receive web push; this
needs APNs on the server), CallKit for incoming DM calls, and screen sharing
(iOS WebViews have no `getDisplayMedia`).

## Building

The Xcode project is generated from `project.yml` with
[XcodeGen](https://github.com/yonaskolb/XcodeGen). Run `xcodegen` in this
folder after adding files or changing `project.yml`. The generated
`Habitat.xcodeproj` is committed, so it opens without XcodeGen.

For the Simulator against a local server, enter `http://127.0.0.1:3100` on the
first screen. Plain HTTP works only for local addresses.

## TestFlight

1. Create `Local.xcconfig` next to `Config.xcconfig` (it is git-ignored) with
   your team id (developer.apple.com > Account > Membership details) and a
   bundle id of your own. Bundle ids are unique across the App Store:

   ```
   HABITAT_BUNDLE_ID = com.yourname.habitat
   DEVELOPMENT_TEAM = YOURTEAMID
   ```
2. Register the bundle id: at developer.apple.com > Certificates, Identifiers
   & Profiles > Identifiers > +, choose App IDs > App, then Explicit, and
   enter the same id. App Store Connect lists only registered ids.
3. In [App Store Connect](https://appstoreconnect.apple.com) > Apps > +, create
   a new iOS app and pick that bundle id.
4. Open `Habitat.xcodeproj` and choose **Any iOS Device** as the destination.
   Choose **Product > Archive**, then **Distribute App > TestFlight & App
   Store** in the Organizer.
5. In App Store Connect > TestFlight, add the build to an external testing
   group. Apple reviews the first build of an external group, usually within a
   day. Then share the public link, or invite friends by email. Members of your
   own team (internal testers) can install without that review.
6. For each new build, raise `CURRENT_PROJECT_VERSION` in `project.yml`, run
   `xcodegen`, then archive again.

The app declares that it uses only exempt encryption (HTTPS), so no export
compliance questions come up on upload.
