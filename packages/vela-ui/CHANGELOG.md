# Changelog

All notable changes to `@luxalgo/vela-ui`, newest first. Vela's own changes, including how it
uses the kit, are in [Vela's changelog](../../CHANGELOG.md).

## [Unreleased]

### Added

- **`@luxalgo/vela-ui/page-layer`, for layers that escape the element they open from.**
  `createPageLayer(element)` gives the menus, lists and tooltips opened from an element, such as a
  toolbar in a row that hides its overflow, a layer over the page. `layerHost(trigger, host)`
  tells a component of your own where to mount what it opens.

### Changed

- **A dialog shows whole wherever its host sits.** When something on the page would clip or cover
  it (a docking panel, a transformed parent, a panel stacked above), it moves to the browser's top
  layer until it closes. What opens from a dialog (lists, menus, color pickers, tooltips) now mounts
  in that dialog. `contained` still keeps a dialog inside its host.
- **A popover opens next to its trigger in a docking or transformed panel.** It was laid out against
  the panel instead of the page, and could land out of sight.
- **On the phone layout, a dialog of a small shell on a wide page opens as a card.** It fills the
  shell, as before, when the shell is most of the screen.

### Fixed

- **A new toast never replaces one that has a number as its `id`.** `toast('Second')` after
  `toast('Mine', { id: 1 })` could take the same number and overwrite the first toast. It now
  gets an id that no toast on the page uses.

## [0.4.7]

### Added

- **An overnight market session color and icon.** `SESSION_OVERNIGHT`, a purple, joins the
  session colors in `@luxalgo/vela-ui/palette`, and the `market-overnight` icon, a moon with a
  star, joins the market status icons.

### Changed

- **Session colors that match the chart's session shading, and simpler market status icons.**
  `SESSION_PRE` is now the warning amber (`WARNING`) and `SESSION_POST` the accent blue
  (`ACCENT`), the colors Vela shades pre-market and post-market hours with, instead of a
  nearby orange and a sky blue. `market-pre` and `market-post` are now a half sun with its
  rays over the horizon and an arrow up or down, `market-closed` is a circle with a bar across it, and
  `market-holiday` is a calendar crossed out.

## [0.4.6]

### Added

- **Components for an AI chat.** Fourteen `ai-*` components draw a chat with a model: a
  conversation that follows a response as it streams, user and assistant messages, markdown
  that renders while it arrives, code blocks with a copy button, a prompt input with file
  attachments and a send button that turns into a stop button, a model selector with a search
  palette, folding reasoning, tool calls and sources, suggestions, message actions, a
  shimmering line of text and a loader. They take the kit's themes and are built with
  `create…` functions like every other component. A page that imports none of them carries
  none of them. See [AI components](docs/ai-components.md).

## [0.4.5]

### Added

- **`circle-plus` icon.** Registered `circle-plus` in the kit's built-in icon registry.

## [0.4.4]

### Fixed

- **A dialog opened on top of another dialog stacks above it.** Opening a dialog that was
  already mounted earlier in the host now moves its backdrop and positioner to the end of
  the host, so nested dialogs such as a symbol picker opened from indicator settings appear
  in front of the dialog that triggered them.

## [0.4.3]

### Added

- **A dropdown menu opens against any box.** `openAt` takes a rectangle as well as a point,
  such as the box of a button the menu does not own as its trigger:
  `menu.openAt(button.getBoundingClientRect())`. The list opens on the menu's `side` of the
  box, with its `align` and offsets, and on the box's other side when that one lacks room,
  so it never covers the button. It keeps its place in its host like any other open menu.

### Fixed

- **An open menu follows its host when the page scrolls.** A dropdown menu opened from its
  trigger stayed at the same place on screen while the page scrolled the trigger away. A
  menu opened with `openAt`, a context menu included, jumped to the top of the window. An
  open menu now keeps its place inside its host, whichever way it opened, and still stays
  where it is when its trigger moves inside the host.

## [0.4.2]

### Added

- **Section headings can carry a mark.** `fieldSection` takes an `info` element, such as a help
  mark, and places it after the heading text, centered on it.
- **A question-mark icon.** The icon set draws `help`, a question mark for help marks, in the
  16-pixel chrome tier beside `info`.

## [0.4.1]

### Added

- **Unavailable choices can say why.** A dropdown menu row takes a `title`, shown as its
  tooltip, so a disabled row can explain what makes it unavailable. A select's options take
  `disabled` and `title` too: a disabled option stays in the list, dimmed, cannot be picked
  with the pointer or the keyboard, and shows its tooltip on hover.
- **Icons for three more chart styles.** The icon set draws `style-linemarkers`,
  `style-stepline` and `style-columns` beside the other chart-style icons, in the same
  16-pixel chrome tier.

## [0.4.0]

### Changed

- **The stat is now the figure.** The component that shows a value under its label is
  `@luxalgo/vela-ui/figure`, with `createFigure` and its slots and theme entry named `figure`.
  Content blockers took the old module's file for a tracking script and blocked it, so a
  page using it lost the component while developing. _(Breaking: import `createFigure` from
  `@luxalgo/vela-ui/figure` instead of `createStat` from `@luxalgo/vela-ui/stat`, and rename
  `stat` to `figure` in your theme's `components` and in CSS that targets its slots.)_

### Fixed

- **Open menus stay on top of the page.** With `@zag-js` 1.47, which a fresh install
  resolves, an open dropdown menu dropped under the content beside it as soon as the pointer
  left it, so it seemed to vanish over a chart. Menus, tooltips and dialogs now keep their
  stacking.
- **A search field's clear cross follows the theme.** Search fields inside a kit host show
  their clear cross in the theme's text color, white on a dark theme and black on a light one,
  instead of the browser's own, which some systems paint blue.

## [0.3.0]

### Added

- **Toasts.** `@luxalgo/vela-ui/toast` shows short notices that stack in a corner and leave on
  their own, with the same calls and options as shadcn's toast. `toast('Saved')` raises one
  from anywhere on the page, `toast.success`, `.info`, `.warning`, `.error` and `.loading` give
  it its kind's icon, and `toast.promise` follows a task from loading to its result. A toast
  takes a description, an action and a cancel button, its own icon and duration, and raising
  it again with the same `id` updates it in place; `toast.dismiss` takes one or all away.
  `createToaster` shows them, over the page or inside a host: the newest in front with the
  older ones folded behind it, spread out while hovered (or with Alt+T), and swiped away
  towards their edge. It takes the corner, the number shown, rich colors per kind, close
  buttons and the toasts' defaults, and a theme sets its width, colors and radius.
- **A treemap.** `@luxalgo/vela-ui/treemap` lays weighted items out as tiles close to square,
  each tinted by its value on a diverging scale (a watchlist's moves of the day, sized equally
  or by market cap). Items with children form groups headed by their name and the median of
  their values, or the mean, the sum or a figure of your own. Tiles show their label and value
  as their size allows, a readout follows the pointer and the keyboard focus, the arrow keys
  move between tiles, and a click reports the tile with its groups. New values repaint the
  tiles in place, and a resize moves them. With `drill`, a group's header zooms into it and a
  breadcrumb, or Esc, leads back. An optional legend shows the scale, and `squarify` lays out
  rectangles of your own.
- **A card.** `@luxalgo/vela-ui/card` holds one subject on a surface of its own: a header with
  an eyebrow over the title and a description under it, an action at its end, then the
  content and a footer past a line. `inset` is the sunken tile for figures inside another
  card, and `sm` is tighter. Its title is a heading, so screen readers move from card to card.
  With `onSelect` the whole card is clickable while a press on a button inside it stays the
  button's, and `selected` marks the current one. Its padding, radius, background and border
  are settings a theme can change.

### Fixed

- **Key caps read on every button.** On the `default`, `up` and `down` buttons, key caps
  (`keys`, `keysEnd`) drew their label in the button's own fill color, so only an empty cap
  showed. Inside a button a key cap now takes the button's text color and draws only its
  outline, on every variant.
- **A dialog's close button has a name.** Screen readers announced it as an unnamed button;
  it is now "Close", in the language of the dialog's new `i18n` option, else the kit build's
  translator. `setI18n` renames it when the language changes while the dialog is open.

## [0.2.0]

### Added

- **A slider.** `@luxalgo/vela-ui/slider` holds a value on a track, dragged or moved with the
  arrow keys, Page Up/Down and Home/End. It reports every move, and once a drag ends it
  reports the settled value through `onValueCommit`, the moment for costly work such as a
  replay's seek.
- **Collapsible sections.** `@luxalgo/vela-ui/collapsible` shows and hides its content from a
  header: a section header with a count (a panel's drawers) or a small group label (a list's
  groups). A button of the host's, such as a row's chevron, can toggle it instead.
- **List rows.** `@luxalgo/vela-ui/item` is a row of a list (a watchlist, alerts, search
  results): media, a title over a description, figures, and buttons that can stay hidden
  until the row is hovered. A clickable row works with the keyboard and screen readers like
  a button, while the buttons inside it keep their own presses; a row with actions makes its
  text the button, as a button cannot hold other buttons. `createItemGroup` stacks rows, with
  a line between them on request; a labelled group is a `group` to screen readers, or the
  `role` you give it (`listbox` for option rows).
- **Sort buttons for lists that are not tables.** `@luxalgo/vela-ui/sort-button` is a column
  header that steps through its sort directions on each press, shows the current one with an
  arrow, and says it to screen readers.
- **A month grid.** `@luxalgo/vela-ui/month-grid` lays out a month of days with a figure each,
  tinted by its tone (a trading journal's P&L by day). Weeks start on the locale's first day,
  and the arrow keys walk the days.
- **Two-line tabs.** A tab's `description` puts a second line under its label, such as a day
  strip's date under its weekday.
- **Key caps and favorite stars in buttons.** A button's `keys` and `keysEnd` show key caps
  before or after its text (`↵ Open`). The `favorite` variant is a star that takes the
  favorites color while pressed. A toggle button can now flip itself (`defaultPressed`,
  `onPressedChange`) and show another icon while pressed (`iconPressed`).
- **A callout panel without a bubble.** `calloutPart(el, part)` makes an element a part of the
  callout bubble's deployed panel (`panel`, `title`, `text`, `actions`, `button`) and gives it
  that part's look, so a panel built elsewhere, such as a chart's timeline-mark popup, matches
  the bubble's, and a theme's `callout-bubble` parts restyle both.

### Fixed

- **What is on or chosen reads in the theme's selected colors.** A dropdown's switch rows, when
  on, fill like the Switch (`selected.bg`, the knob in `selected.fg`) instead of the accent,
  as does the slider's range and thumb, and a month grid marks today in bright, bold type:
  white on a dark theme, black on a light one.
- **The kit's styles stay inside the kit.** Once a page created a kit component, the kit's
  styles also reached the page's own components that use the same part names, such as a
  shadcn/ui select, switch or button, and restyled them. A component's styles now apply only
  inside kit hosts (`ensureUIHost`), the menus, dialogs and tooltips they open, and themed
  hosts, so the page's own components keep their look. A component mounted outside any kit
  host gets none of the kit's styles: mount it in one, as the README shows.

## [0.1.0]

### Added

- **The first release of Vela's component kit as a package of its own.** Buttons, badges,
  tabs, toggle groups, dialogs, drawers, dropdown and context menus, tooltips, hover cards,
  popovers, form controls (checkbox, switch, input and input group, text area, number field,
  select, color picker, date picker, the settings field layer) and data components (data
  table, stat, sparkline, donut, bar, line and scatter charts, key caps, empty states), one
  import path each (`@luxalgo/vela-ui/<name>`), so a bundle holds only what it imports. Every
  component is `create<Name>(props)`, returning a handle with its element and `destroy()`;
  overlays and composite controls run Zag state machines for their keyboard behavior and
  accessibility. `disposeWithin(root)` releases every control in a subtree you discard.
- **One typed theme config.** `createTheme` builds a theme from a brand color, a radius
  scale, a font, any token by name, each component's settings and, when settings are not
  enough, a component's CSS by part; `applyTheme` writes it once per document as a rule in
  the `vela.theme` cascade layer. `checkTheme` lists what a theme gets wrong, a theme of
  colors alone is plain JSON checked by the shipped JSON Schema, and the dark and light
  themes also ship as plain CSS files.
- **Styles that give way to yours.** Component CSS sits in the `vela.ui` cascade layer and
  styles parts by their `data-slot`, variants by `data-variant` and `data-size`, so a page's
  own CSS overrides it without `!important`. Every scroller inside a kit host shows one
  themeable scrollbar (`scroll`, `scroll-size`).
- **A reference inside the package.** `manifest.json` (every component's import, props,
  variants, parts, settings, the tokens it reads and an example), `theme.schema.json`, the
  guides (theming, what to change and where, writing a component) and `llms.txt` for coding
  agents, all generated from the source.
- **Agent skills.** Three skills in `skills/` teach a coding agent to use the components,
  theme them and write new ones, in the Agent Skills format: `npx skills experimental_sync`
  links them into a project once the package is installed, and `npx skills add LuxAlgo/Vela`
  installs them from the repository. `llms.txt` and the `AGENTS.md` block `add` writes point
  at them.
- **A command line and a lint config.** `npx @luxalgo/vela-ui add`, `diff`, `check` and
  `list`; `@luxalgo/vela-ui/stylelint` checks CSS written with the kit's `css` tag against the
  kit's rules.

ES modules only, for the browsers with `color-mix()`: Chrome and Edge 111, Firefox 113,
Safari 16.2.
