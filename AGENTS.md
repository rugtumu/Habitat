# Working on Habitat

Habitat is a fork of [Haven](https://github.com/ancsemi/Haven), a self-hosted
chat and voice server (Node.js, Express, Socket.IO, SQLite; the client is plain
JavaScript with no build step). Upstream moves fast, so the fork stays small.

## Rules of the fork

- **Prefer a theme or a plugin over a core edit.** Habitat's look lives in
  the Grafit theme files and `plugins/HabitatLayout.plugin.js`.
  Read `docs/theme-authoring.md` before changing a theme or the layout.
- A core edit (anything under `public/js`, `src`, `server.js`) must be small and
  carry a `// Habitat fork:` comment saying why. Locale files keep "Haven"; the
  name is swapped at load time in `public/js/i18n.js`.
- Do not add dependencies, and do not touch the Dockerfile or compose files,
  without being asked.
- Comments explain why, in plain sentences. Commit messages are one imperative
  line, then a short body.

The channel header omits the Android and desktop app download buttons. The
welcome queue skips the Android promotion because its modal is absent from
the page. Habitat omits the desktop promotion from the page and welcome queue.
Recovery records its first display on the account. Codes remain available in Settings > Profile & account. Push setup failures appear in the notification settings.
The header update pill is off (the page never checks GitHub); admins check for a release in Settings > Admin.
An admin can set the server's default sounds from its uploaded sounds (Settings > Content & integrations > Default sounds: message, mention, someone joins or leaves your call, you join or leave a call, incoming call; `default_sound_*`). Message and mention apply until a member picks their own; Haven's channel join and leave sounds are a different event and keep their own picker; the sound files stay on the server, not in this repository. Members choose Visual effects in Settings > Interface & accessibility.

## Where things are

| What | Where |
|---|---|
| Theme: tokens, polish, motion, phone fixes | `themes/habitat-grafit.theme.css` |
| Light palette and light-only surface repairs (imports Grafit) | `themes/habitat-grafit-light.theme.css` |
| Icon and badge drawings (source) | `scripts/habitat-icons.js` |
| Layout: sidebar, menus, add channel dialog, call buttons, call stage, voice list profiles, connection details | `plugins/HabitatLayout.plugin.js` |
| Emoji to icon swap (upstream plugin, lightly extended) | `plugins/HavenGlyphs.plugin.js` |
| Fonts and their licenses | `themes/habitat-fonts/` |
| VPS setup and how to switch the look on | `docs/examples/habitat-caddy-coturn/README.md` |
| What to do on the server after a push | `docs/examples/habitat-caddy-coturn/UPDATING.md` |
| Avatar decorations, profile effects, card colour presets (drawings and manifests) | `public/habitat-cosmetics/` |
| Drawing them on avatars and cards, Edit Profile pickers | `public/js/modules/app-habitat-cosmetics.js`, `public/css/habitat-cosmetics.css` |
| Server whitelist for decoration and effect ids | `src/habitatCosmetics.js` (tests: `test/habitatCosmetics.test.js`) |
| iOS app (native shell, TestFlight steps) | `ios/` (`ios/README.md`) |

The icon block at the end of the theme is generated. After changing an icon or
badge run `node scripts/habitat-icons.js`; never edit between the
`HABITAT-ICONS` markers by hand.

## Theme and layout conventions

- Grafit marks an unread channel with a short white pill at the sidebar edge and a semibold name. Muted channels omit the pill. Personal mentions and replies show their count. DMs and collapsed groups keep numeric badges. The quick switcher keeps its unread dot and groups text channels, voice rooms and DMs. Private text channels and voice rooms keep their kind's icon with a small lock in the lower right (`--hb-icon-hash-locked`, `--hb-icon-voice-locked`).
- Escape closes the front surface before it closes a thread or jumps to the latest message. Shift+Escape uses the same bulk read as the channel and DM menus.
- The main conversation and composer share a density-dependent text column. The thread feed and reply field share a narrower column in docked and floating views. The Settings sample follows Cozy’s avatar and gap. Keep date labels inside messages so pagination still counts the original rows.
- At the start of loaded channel history, the title and hint scroll with the first message as list pseudo-elements. A DM introduction shows the partner’s face, display name, username and profile action, or the group’s name and mark. Put it inside the first message so pagination keeps its original rows. Empty introductions sit beside the list. The default composer’s Add menu starts with Upload. One Emoji button opens the expression picker (Emoji first, then the last tab used); `#gif-btn` stays in the page, hidden, because the picker reads it for GIF permission. On phones the round Add and Send controls flank the pill containing the draft and emoji. Send keeps its place, muted until there is text or an upload. The typing row reserves 20px on phones and 24px elsewhere, plus the bottom safe area while the keyboard is closed. The opening unread banner overlays the top of the message list. Its button dismisses the count for the open conversation.
- Channel, DM, member and message lists use one roving row stop. Preserve channel codes, user IDs and message IDs on redraw. The focused row’s own buttons stay reachable with Tab.
- In the touch phone drawer, hold a channel, DM or list heading for its actions. Only the permitted Add button stays visible on a resting heading.
- Every avatar is a circle, with its presence mark on the circle's edge (85.3553%). Edit Profile has no shape picker, and each avatar builder ignores the shape Haven still stores per account; the stored value stays untouched. `test/habitatCircleAvatars.test.js` covers the builders.
- Member rows open profiles. Group online members by the highest visible role supplied for this channel that is shown separately (`list_separately`, a switch in the role editor; the server sends it as `listRole`), then show Online and Offline. Sort names alphabetically within each group and count only search matches. A member who chose Invisible sees their own row under Offline. Birthday marks appear beside member names and on profiles. On touch the profile carries the DM and moderation actions. User volume and Mute appear only on a card opened from a voice room participant or the call stage (`VOICE_PROFILE_OPENERS`). Another member’s default card can show a personal note saved in this browser.
- The default message toolbar shows React, Reply, Edit on your own messages, and More. More opens the full message context menu, including Quote. Personal orders fill available slots. The message context menu offers four quick reactions and the full picker when reactions are available. Left and Right move within that row. Up and Down traverse the menu.
- On touch phones a 450ms hold opens the message action sheet. Preserve scrolling, selection, media actions and the keyboard and screen-reader path through the dots. Show the dots on keyboard focus and use the freed trailing space for message text.
- List placeholders use `.surface-state` on the status line. Keep interactive lists outside live regions. A read that waits for a server reply needs a deadline and a Retry action in its own panel.
- Group a public search page by channel. The Mentions inbox keeps time order and identifies the channel and server on each result. Threads use known forum titles and closed state. Opening the list must not fetch replies and mark a thread read.
- Popovers use the Grafit surface, edge, shadow and directional entrance tokens. Tooltips are reserved for information not otherwise visible: a full timestamp, who reacted, a badge's description, a rail server's name, a cut-off name, a shortcut, a status mark or a disabled control's reason. A title that only names a control becomes its `aria-label` and is set aside in `data-hb-title`; mark anything else informative with `data-tooltip`. Keep that rule, tooltip timing and title ownership in Haven’s tooltip module (`public/js/modules/tooltips.js`), and context-menu navigation in the shared keyboard handler.
- Touch phones use bottom sheets for action menus, status, profiles and pickers. Keep the sheet above the drawer and its dismissing scrim, with room for the home indicator and landscape cutouts. Opening emoji, GIF or full reaction search focuses the panel. Tapping its search field brings up the keyboard.
- Desktop Settings fills the viewport. Keep its five member pages, four admin pages, permission filtering, member category list on phones and native admin category picker. Profile & account opens with the member's card. The admin save bar, with Reset, appears only after an edit to a field Save applies (`ADMIN_SAVED_FIELDS` in `app-settings-pages.js`).
- Edit Channel opens the channel settings dialog. Its permission editor uses channel-scoped assignments, and its Invites and Webhooks pages follow the selected channel’s available actions.
- Invite, server-rail and audio dialogs contain Tab and return focus to the launching control on dismissal.
- Prompts focus the input. Confirmations focus the primary action, or Cancel for a destructive action or an external-link warning. Defer focus until the opening keystroke has finished and restore it on dismissal.
- Layout labels belong under `habitat` in all thirteen locale catalogs. The new Messages labels ship in English and Turkish. The other eleven catalogs use the English wording until translated. The plugin keeps English and Turkish fallbacks.
- Turkish (`public/locales/tr.json`) is Habitat's own locale and the default when the server has not chosen a language; an admin can choose another, and each member can choose their own. At the owner's request this is the one place the fork touches the server: `tr` is accepted in the two `default_locale` lists in `src/`.
- Server and account dialogs reserve one filled action per footer. Put a Grafit mask on its own decorative span so a translated label can wrap and Haven’s mono and Glyphs styles each paint one mark.
- Sizes in `rem`. Colours through the tokens at the top of the theme.
- Motion animates `opacity`, `translate`, `scale` or `rotate` only, never
  `transform`, never longer than 0.25s, nothing looping. Reduced motion is left
  to Haven's own `html.reduce-motion` switch.
  The one exception is avatar decorations and profile effects: their own SVGs
  may loop. Lists show the `.static.svg`; hovering or focusing the row, an open
  profile card or Edit Profile plays the animated file; under
  `html.reduce-motion` they always stay still.
- Decorations and effects are ids from the manifests in `public/habitat-cosmetics`
  (`decoration` and `profile_effect` on users; the server refuses anything
  unlisted). A decoration is an `<img>` 1.2 times the avatar, centred on its
  circle, above the face and below the presence mark, never changing the
  avatar's box; it hides an uploaded Haven border. The effect lies over a
  profile card's background and banner and under its text. Check alignment
  with `getBoundingClientRect` (centre within 0.5px, ratio 1.2, not clipped).
- A member's own profile theme (`.has-profile-theme`) and banner header mode
  are their choice: surface rules keep their colours, not a different layout.
  A themed profile card uses the default card's markup and structure. Its
  gradient is the card's background, panels and buttons use translucent tints
  with 4.5:1 text, and the banner keeps the ring artwork in the member's colour
  unless they uploaded a picture. On phones the default banner ends at the opaque header.
- The layout moves whole `data-haven-region` elements and named controls.
  Messages also moves the DM list heading and the pop-out’s title and avatar.
  Record each original position and restore the page exactly on disengage.
  Keep anything hidden by the layout reachable elsewhere. The owner removed games, scores and forum creation from the interface, and existing forums still support reading and posting.
- It has two shapes: `desktop` (901px and wider) and `compact` (below).
  At 769–900px the rail and navigation stay on screen and Members opens in a
  drawer. At 768px and below navigation also opens in a drawer. Each phone
  drawer leaves at least 3.5rem of the conversation visible and grows to
  26rem. Check 375, 390, 430, 800 and 1440px in both Grafit palettes.
- Messages sits on the desktop rail, beside Find a conversation at 769–900px,
  and at the top of the phone drawer’s real 4.5rem server rail. It switches
  to Haven’s DM list. A second press or the server icon returns to channels.
  Guests see channels. The rail’s + opens Add, Manage and Sync. Only server
  bubbles and Messages carry unread, hover and selection edge pills.
  The server name and chevron open server actions.
- The phone drawer footer holds Servers, Messages, Mentions and You. Both
  Messages controls share a list and badge. Mentions opens its search results.
  You opens Edit profile, Status, Settings and Log out and keeps the member’s
  pre-call audio controls reachable. On larger screens the avatar and name
  open the account menu, with dedicated Status and Settings buttons. The menu opens with the member’s avatar, display name, username and presence at every width.
- Phone swipes follow the finger in either direction. Leave vertical scroll,
  horizontal scrollers, selections, call media and the system edges alone.
  Swipe to open panels defaults on in Interface & accessibility. Switching
  it off restores Haven’s edge gestures. Focus follows the open drawer.
  Browser Back dismisses the front surface, opens the channel list, then leaves.
  The native shell handles its own Back. A same-URL history entry can survive
  disengagement. Release the handlers, inert state and drag styles on teardown.
- The Members panel has a fixed position on the right and a fixed width of
  15rem on desktop. Show member list in Settings > Interface & accessibility controls its desktop visibility and defaults on per browser. On tablets
  and phones the drawer button sits beside the Members title in the open drawer
  and returns to the header on dismissal. Invite people leads the server menu when Haven
  allows it. All members is a server menu row and a small icon button beside the
  Members title; both follow Haven's own button for permission. The voice roster stays on the stage and each room lists its
  participants on the left.
- Tapping the phone title or More opens the channel sheet. The channel name and topic
  sit above round Search, Pins, Threads, Files and available Join call controls.
  Channel settings groups code and move actions at the bottom. Text channels show
  Members in the header when the drawer is closed, direct DMs show Call and Profile, group DMs show Call, and an
  active call keeps its stage shortcut.
  Tablets use the header call button. Topic editing lives in the channel menu
  above code and move actions.
- In Messages the shared search field reads “Find or start a conversation”. Mentions and replies and Notes to self precede Direct Messages. The heading’s + opens the recipient picker for a DM or a group. Rows keep a 2rem avatar, room for presence, an optional custom status or group count, and a numeric unread badge beside the edge pill. DM rows and headers use Haven’s DM roster and the same status dots and labels as Members. Closing a row hides the conversation and preserves its history.
  Closing the main DM returns to Messages with nothing selected. Each account remembers the latest message ID at close in this browser. Only newer incoming activity in an unmuted DM brings the row back automatically.
- A DM header identifies the partner or group in both the main pane and pop-out. The partner’s avatar opens their profile. Pins and Search in the pop-out’s More menu open that DM in the main pane. In a one-to-one DM the profile toggle opens the partner’s card in the right dock or compact drawer. Group DMs keep the participant list.
- Members stays beside an open voice room stage on desktop when enabled in Settings. The compact drawer button reflects the drawer’s open state.
- The connected voice bar, header title and voice indicator trigger a check
  of the live call's channel. Joining the displayed voice room hides its
  introduction and gives the open stage the full conversation area. The
  introduction previews up to six participants and keeps the count and Retry
  action readable. The connected status opens connection details. The room
  and server line returns to the channel carrying the call.
- The call stage (`[data-habitat-call-stage]`, built in `_buildCallStage`)
  holds Haven's voice roster, camera panel and stream panel as they are. The
  panels dissolve with `display: contents` and each of Haven's own tiles is
  given a grid cell; tiles are never rebuilt or re-parented one by one, so
  their buttons and handlers keep working. `HabitatLayout.stageGrid` picks the
  largest tile that fits, preferring more columns on a landscape stage within 10% of that width. Regular tiles use 16:9 and may narrow to 4:3
  below 30rem of usable stage width. Enter and Space enlarge a tile. Escape
  dismisses a menu or popover before it returns an enlarged tile to the grid.
  A camera with its owner's name plate has one enlargement
  tab stop. The participant strip can be collapsed and reopened. Whole-stage
  fullscreen brings the call controls and the live toast container into the stage.
  Exiting or disengaging restores the toast container to its original position. Haven writes sizes and `display`
  inline on its panels, which is why the stage carries four `!important`
  rules. The layout test lists them.
- Haven reuses identical roster snapshots and can redraw every voice row
  when a member's state changes. Anything that
  should happen once per person (the join and leave effects, the avatars on
  the stage) is keyed by who is there, never by which element is new.
- Muted and deafened are one pair everywhere: `mic-off` and `headphones-off`,
  drawn as filled silhouettes with a clear gap beside the two-unit slash. Room
  rows show them at 1rem in quiet grey, stage name plates on their plate, and
  the account bar in the danger colour. Mentions, mute, deafen and settings in
  the account bar are four equal 2rem buttons with 1.25rem drawings.
- Desktop call controls mirror Haven's real buttons, including availability.
  The dock is always shown in a fixed band below the tiles; the grid
  reserves that band, so nothing moves. Only in whole-stage fullscreen does
  it fade in place after 2.5 seconds without pointer movement or a touch;
  keyboard focus, hover on the dock and an open call menu keep it shown.
  Tapping a tile also enlarges it. Its own controls keep their actions.
  The compact stage keeps Haven's touch controls. A shared screen can be
  opened from the participant's Watch stream button with a pointer or keyboard.
  More opens call settings, connection details, Soundboard, Listen Together
  and actions for the pictures on stage. More sits just before Disconnect in
  both stage docks. On tablets and phones the real dock buttons are Camera, Share, Mute,
  Deafen, More and Disconnect. Undocking restores the header audio buttons.
  A bar above the composer returns to the live call or toggles mute while
  the stage is closed. Voice settings open below the stage, and their close
  button returns focus to More.
- A DM call opens the stage as a band above the conversation
  (`data-habitat-dm-call`). Without a camera or screen it shows faces in a
  row with a green ring for the speaker (`HabitatLayout.dmCallShape` returns
  `faces`), and never the room's tile grid or enlargement. A picture turns it
  into tiles side by side in a band the member resizes. The dock stays
  visible. The band, the DM header ("Aramada · 03:12") and the DM row's phone
  mark read `app._dmCallInfo`. `_syncDmCalls` in `app-calls.js` derives each
  call from Haven's voice counts. It runs from `_labelCallButton`, plays the
  caller's ringback until a second person joins. The server stores the
  closing line of an answered call as a `call_summary` message (author =
  caller, content `{"durationSec":n}`) beside `missed_call`; the client
  draws it from the number. A ring held back by the server's repeat-call
  limit sends `dm-call-ring-held`, which stops the ringback and asks the
  caller to wait. `dm-call-state` carries `answeredAt` and the server's
  `now`, so a reloaded timer continues from the answer.
  The incoming card focuses Accept unless the member is typing. Escape puts
  it away without declining. Do Not Disturb silences the ring.

- A server banner larger than a 4K frame is shown, and uploaded, as a copy
  scaled down to one (`_showBanner` and `_bannerCopy` in
  `public/js/modules/app-branding.js`). Chrome decodes an oversized picture
  again on every repaint over it: a 70 megapixel banner held a live server
  to six frames a second while the page's own code sat idle.

- The page opens straight into Habitat. `public/js/theme-init.js` marks the
  root with `data-habitat-boot` before first paint when Habitat is the saved
  layout; the regions the layout moves stay out of sight until the plugin
  stamps `data-habitat-layout`. Static CSS placeholders paint the header, recent
  messages and composer during that interval. Desktop also shows channel rows and
  the account bar. The mark expires after three seconds if the plugin fails. A returning member lands in
  the last conversation saved in `habitat_last_conversation_<userId>` once
  the tab is visible. DMs follow the member’s opening preference. Opening a
  conversation marks it read, so a new device starts at Welcome. The message list carries
  `data-history` (pending, loading, ready, start, empty, failed), and the
  conversation introduction shows only for `start` and `empty`.
- The manifest uses the dark Grafit rail colour for the installed splash.
  For a saved Grafit palette, theme-init chooses the iOS status-bar style at
  startup. Light uses the space iOS reserves above the page. The browser
  theme colour follows the open phone rail and returns to the channel header.

## Running and testing

```bash
npm install
HAVEN_DATA_DIR=/tmp/habitat-dev PORT=3100 HOST=127.0.0.1 FORCE_HTTP=true ADMIN_USERNAME=admin node server.js
```

Register as `admin` to get an admin account. Then set the look in the browser:
choose **Habitat Grafit** or **Habitat Grafit Light** in **Themes** (Settings > Interface & accessibility > Appearance, also opened by Themes in the
Habitat server-name menu),
**Habitat** in Settings > Admin > Operations > Advanced and **Glyphs** in Interface Icons. Publish both
Grafit cards so members can choose either and server templates include the
imported sheet. To make Light the server default, select it in Settings >
Admin > Branding > Appearance & Welcome > Default Theme and click **Save Settings**.

```bash
node --test test/habitat*.test.js
npm test
```

The full suite takes about ten minutes. On macOS two `tunnelCloudflared` tests
and one `serverListSync` test fail without any change of ours; they pass or are
irrelevant on Linux and alone.

Unit tests do not prove the interface. Open the app and look: screenshots at
1440px, 800px and 375px, and read values back from the page rather than assuming.

## The live server

The live server is in use by real people; its address is kept out of this
repository. Look, do not touch: no messages, no channels, no saved settings,
and do not open a channel that shows
an unread count (that marks it read for the account). Deploying is done by the
server's owner; the steps, checks and rollback are in
`docs/examples/habitat-caddy-coturn/UPDATING.md`.

## Open work

1. **Voice.** The Voice room template sets voice on and text and media off.
   Habitat groups these rooms in the sidebar and opens the call stage on join.
   A room with a category stays under that category beside its text channel
   and keeps its room behaviour there (`data-habitat-room-row`).
   Speaking, mute, room changes, a camera and a screen share have been checked
   with two browser accounts and generated audio and video (canvas streams in
   place of real devices). Real cameras, real screen capture, more than two
   live participants and the six-button phone dock still need a real call.
   An automatic rejoin preserves and announces the current mute and deafen choices.
   Each voice slot records the web tab that joined it (`tab` from
   `getRelayClientInfo`). A `voice-rejoin` from a different tab of the same
   member gets `voice-kicked` and the slot stays with the newer join; a
   rejoin that does take over a live socket now tells it too.
   During a call the tab icon becomes Grafit's mic-off or voice-off drawing
   while you are muted or deafened (`_applyCallFavicon`); the title stays plain.
   Hiding your own shared screen detaches its preview until you show it again.
   Listen Together: an emptied room keeps its track and queue for five minutes
   (`clearMusicWhenEmpty`), so a reload or a short trip to another room brings
   it back on rejoin. Moving rooms closes the old room's player. Haven's header
   "music playing" button has no slot in the layout, so the Listen Together
   button first reveals a minimized player (`_revealMusicPlayer`).
2. **Call quality.** A call is a mesh: a shared screen and a camera are sent
   once to every other person. `public/js/voice.js` gives up to three viewers
   the full screen share cap and holds the whole share to three caps beyond
   that (`_screenShareOf`) and gives the
   camera a ceiling per quality (`_applyWebcamBitrate`); `test/habitatMedia.test.js`
   covers both. On the mesh a viewer who closes a share, or has not accepted
   it, is no longer sent the picture (`updateScreenViewers`; the sender's
   encoding is switched off, never the track), and the split counts only the
   people being sent to. A sharer can tune a share for motion or for text
   (`haven_screen_hint`). Video is offered H.264 first (`_preferHardwareVideo`,
   before every offer and answer): browsers default to VP8, which they encode
   and decode in software, one encoder per viewer on the sharer's machine.
   Whether a given machine really uses its hardware for it shows in the
   connection details ("Picture you send") where the browser reports it; the
   relay (SFU) path still takes the browser's default. A share starts at a
   useful rate instead of the browser's half-megabit guess (`_videoStartSdp`
   writes `x-google-start-bitrate` into the remote description): measured
   locally at 1440p60/10 Mbps, 4 Mbps and 1080p by the third second instead
   of 3 Mbps and 540p by the sixteenth. At 60 fps a share is 1080p until the
   line gives it more than about 10 Mbps; "Text" keeps the size and drops
   frames instead. Still open: coturn in the example setup has no
   bandwidth limit. Haven's built-in voice relay (an SFU,
   Settings > Large Server Setup) sends each picture once however many people
   watch and stops sending a share to a viewer who closes it. It was tried
   locally with two accounts: the call stage and the connection details work
   through it. It is not switched on on the live server; the steps are in
   section 6 of `docs/examples/habitat-caddy-coturn/README.md`.
3. **Light theme.** Grafit Light shares the base sheet’s fonts, icons and layout.
   Visual review at 1440px and 375px, including a camera and screen share in
   both themes, remains open.
4. **Native apps.** `ios/` is Habitat's own iOS app: a Swift WKWebView shell
   around the server's web client, no dependencies (see `ios/README.md`). It
   has been checked in the Simulator against a local server: setup, login,
   Grafit, the phone drawer. Still open: a real-device call, push (APNs),
   CallKit, a first TestFlight build. Android is not started.
5. **Installed phone web app.** Check cold launch and relaunch on an iPhone in
   both palettes, status text and safe areas, keyboard opening and dismissal,
   long-press selection and Android system Back. Check sheets with 125% text
   and a camera and screen share in a two-account call.
