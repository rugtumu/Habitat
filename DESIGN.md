# Habitat Grafit

The web client follows Discord’s server, channel, conversation and member navigation. A separate Messages list shares the same conversation pane. On phones both lists use the existing navigation drawer. Keyboard and touch users can open the same channel actions.

[Discord navigation reference](https://support.discord.com/hc/en-us/articles/360045138571-Beginner-s-Guide-to-Discord)

The rail (#14171a), navigation (#1d2023) and conversation (#24282b) step from dark to light in a neutral graphite. Jade (#64b99f) marks primary actions and the selected server bubble. The selected channel uses the active Grafit surface and primary text. A brighter green (#5fd08f) marks presence and the speaking ring. The sidebar skyline and the smaller channel mark share a deep jade night palette. Preserve the server banner and members’ profile colours. Elevation and borders distinguish a menu from its parent surface.

Habitat Grafit Light puts the conversation on white (#ffffff), the navigation on a pale grey-green (#f4f6f6) and the rail one step darker (#e0e5e4). White cards have a fine edge and a soft shadow. Deep jade (#146a55) marks actions, green (#228b3b) marks presence, and a warm horizon sits behind the daytime skyline. Author and role colours are shaded toward graphite for readability. The call stage follows the page palette. Camera and screen-share letterboxes, nameplates and over-video controls keep their dark surfaces in both themes.

[Secondary reference for dark control surfaces](https://styles.refero.design/style/3b6a17f0-3bdf-418c-a95e-0b89e5a8b2f8)

Use the bundled Figtree family for conversation and controls, and Bricolage Grotesque for introductions and titles. Cozy puts a 40px avatar and a 16px gap beside each group. Follow-ups, system notices and the composer text use the same text column, which follows the chosen density. The typing line reserves 16px above the field. The channel title marks the beginning of the loaded history and scrolls away with it. Room and member names use 1rem, with larger type for profile names. A member’s own banner colour supplies the bands on their profile cover. The server menu, composer and call dock use Habitat’s existing icon set. Keep animation brief and respect reduced motion.

The 72px rail holds 48px server bubbles with 8px gaps. An edge pill grows from 8px for an unread server to 20px on hover and 40px for the selection. The Messages button on the desktop rail shows the native DM list in the sidebar and carries its unread count. In compact it sits beside Find a conversation. Browsing the list leaves the current chat open. Pressing Messages again or choosing the server icon brings back channels. Find a conversation searches both lists. A member’s profile offers the action to start a new DM.

The channel and member sidebars each start at 240px on desktop. The server name and channel header each have a 48px row. In the channel list, 20px type marks align names in 32px rows with 2px between them. An unread room has an 8px white pill on the left. Personal mentions and replies have a count on the right. The account footer reserves 52px for identity, presence and controls.

The channel header pairs the room name with its topic. The Members icon shows whether the list is open. The list groups online members by their highest visible role, then shows Online and Offline. Each 44px row has a 32px avatar and room for one status line. Invite Users is available in the server menu for members with permission. On a phone the channel menu holds pins, files, threads and the action to join a text channel’s call.

Account IDs select the artwork for members without profile photos across chat, the roster, profiles and direct conversations. The voice directory groups dedicated voice rooms and temporary voice rooms in the sidebar. Show each participant below their room and outline the speaking member’s avatar in green. Joining a dedicated room replaces its introduction with a full-height call stage. Closing the stage reveals any earlier message history. During other calls the grid control puts the stage above the conversation. The same member actions stay available in both positions.

The call stage is one grid for everyone in the call, sized so that all tiles fit on one screen without scrolling. A camera fills its owner’s tile, with the name on a dark plate. A screen share takes the large spot and the people move to a single row beneath; clicking a tile or pressing Enter or Space enlarges it. Repeating the action or pressing Escape returns to the grid. A second shared screen waits in that row: the first keeps the large spot until the viewer picks the other, or asks for both with the button at the top of the stage. On a desktop the stage shows the call buttons along its bottom edge on hover or keyboard focus. They mirror the sidebar controls. More opens the call menu from the desktop dock and the compact call bar. Someone joining settles into the stage and into the list under the room, someone leaving fades where they were. When participants join or leave, the other tiles glide into place over 180 milliseconds. Resizing the window updates their positions immediately. Alone in a voice room, the stage says so under the one tile and offers Haven's invite. On a phone notices rise from the bottom, clear of the header. When the row gets crowded the tiles shrink to faces and the names move to the tooltip.

At 901px and above the account and call controls share the left footer. On phones the channel title, search and channel actions share the header. Account settings open on a separate page with a category column on desktop and the native category picker on narrow screens.

Threads align grouped replies and composer text on a shared column at each density. The thread list, search results and pins share row spacing and keyboard focus. Gallery tiles show filenames on hover or focus, and keep them visible on touch. Both media viewers keep the filename and actions together at the top.

Emoji and reaction cells measure 32px with a fine pointer and 40px on touch. On the sign-in card, Login and Register share a segmented control. Link Server and admin recovery live under Other ways to sign in. Confirmations focus Cancel and return focus to the opener when dismissed.

Grafit uses a 2px jade outline for keyboard focus. Disabled controls keep their shape at reduced opacity. A pending action keeps its width and shows a static ellipsis. Field errors sit below the input, share its danger colour and clear when the member edits it.

Loading and empty lists use a centred, muted line in the content area. A failed read names the missing content and offers Retry there. Failed message media retain a filename when available.

Tab enters each main list once. Up and Down move between rows, Home and End reach the edges, and the menu key opens actions. Enter opens the conversation or member profile. In message history, Enter opens actions, E edits your own message, R replies, Delete asks for confirmation and Shift+Delete deletes immediately. Escape returns from history to the composer after open surfaces have been dismissed.

Channel, DM, member and message menus put everyday actions first. Hairlines separate organisation and management, and destructive actions come last. Arrow keys, Home, End and initial letters move through available items. Escape returns focus to the opener.

Grafit’s default profile has a 96px cover, an 80px avatar and a 24px display name. The action row includes the member’s DM, permitted call controls and a personal note saved on this browser for the signed-in account. Hover previews omit the controls. A member’s custom profile theme keeps its own presentation.

Server and account windows use the Settings type scale and wrapping action rows. Mark the primary action once per footer and outline destructive controls until hover or confirmation. Scaled text and selected role names keep their own space beside decorative icons.
