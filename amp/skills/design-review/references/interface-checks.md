# Interface checks

Use the project's actual primitives and tokens. These checks supplement the task's visual
review; they do not prescribe a framework or aesthetic.

## Composition

- Squint at a capture at the width the user views, or blur it, and list its bands top to bottom: each
  a run of content or controls with empty space above and below, and the job it does. Two
  bands that serve one job, such as a search box and the filters that narrow the same list,
  are a finding.
- Measure the gaps between neighbors in the first viewport on the rendered page. A gap between
  groups smaller than twice the gap inside them, peers set at different gaps, and an edge that
  lines up with no other edge are findings.
- Measure a container's padding as the user sees it, from its edge to its first and last line
  of text or control, less each line's half-leading and any margin a child adds. Top and
  bottom that differ by more than 4px are a finding; fix the margin or line-height that adds
  it.
- Run [geometry.js](../scripts/geometry.js) in the rendered page: evaluate the file's trimmed
  text as one expression through a driver the session already has, such as Playwright's
  `page.evaluate(source)`, the host's preview evaluate, or the `verify-<app>` CLI. Where none
  can evaluate, the review names these measurements as unverified; a build run that owns the
  CLI adds an `eval` command per that skill's rules. Set `globalThis.geometryRoot` to a
  selector first to scope it. It returns findings for an
  avatar or icon off its first text line, uneven vertical padding, two dividers with nothing
  between them, a row whose text leaves its list's edge, a heading off its rows' edge, and a
  rounded fill whose radius is not the outer radius minus its inset. Hover a row before
  running it to measure the hover fill. Each finding is a candidate: open its crop and keep it
  when the crop shows it.

## Forms and actions

- Every field has an accessible name. A visible label is one choice: where the design shows
  none, such as a sign-in email or a search box, the placeholder names the field and
  `aria-label` carries the same name. Do not add a label the design left out. Where a label is
  shown, clicking it focuses the input. Types, autocomplete, and input mode fit the requested
  data.
- Forms support Enter where submission is appropriate. Pasting and password managers work.
- Validation preserves entered data and identifies the affected field with a useful recovery
  action. Async feedback distinguishes loading, failure, and completion.
- Repeated submission does not duplicate an action. Irreversible actions follow the product's
  confirmation or undo pattern. Do not add confirmations to routine controls by habit.
- Icon-only actions have accessible names. Loading does not erase the action's meaning.

## Keyboard, touch, and overlays

- Keyboard users can reach and operate what pointer users can. Native elements and established
  primitives manage focus. Dialogs return focus to their trigger; menus follow their pattern.
- Focus is visible and remains clear of sticky chrome. Tooltips do not carry essential content
  or interactive actions. A popover escapes clipping ancestors through the project's portal.
- Targets suit pointer precision and platform requirements. Check adjacent targets and mobile
  safe areas. Test mobile input text at its rendered size for unwanted focus zoom.
- Hover-only effects are gated for hover-capable pointers. Content and actions remain available
  on touch. Do not block scrolling or zooming unless a real gesture interaction requires it.

## Text, images, and layout

- Use role-based type and spacing, not new literals for every element. Choose one or more font
  families from the brief and system; no font family is banned for being common.
- Font weights and styles actually load. Titles wrap with their content. Truncated essential
  text stays reachable. Long URLs, IDs, translations, and mixed-direction text do not escape.
- Use tabular figures where changing values or numeric columns need stable alignment. A
  monospace font is not required for every number.
- Light text on a dark surface reads tighter and thinner. Give it a little more line height
  (about 0.05 to 0.1) and tracking (about 0.01 to 0.02em), and one weight step for a thin face.
- Product UI keeps a fixed type scale. Fluid `clamp()` type belongs to marketing pages, with
  its maximum no more than about 2.5 times its minimum.
- Headings use `text-wrap: balance` and prose uses `pretty` where supported. A heading has more
  space above it than below it.
- Browser surfaces take the palette instead of defaults: text selection, caret, scrollbars,
  focus ring, and link underline offset.
- Group related content with spacing and shared edges. Borders and backgrounds may express
  grouping, selection, or state. Do not delete a meaningful border because a fill also exists.
- Responsive changes follow content and the established breakpoints. Check overflow, 200%
  zoom where applicable, and the supported theme and writing direction.
- Images have suitable alternatives, reserved aspect ratios, and a clear loading/failure
  behavior. Decorative images do not add screen-reader noise. Use the actual assets where
  possible, and label temporary fixtures rather than inventing product claims.

## Color and theme

- Secondary text on a colored surface takes a darker or lighter step of that hue, not gray.
- A ramp built in OKLCH lowers chroma near white and black instead of keeping it constant.
- Translucent overlays make contrast depend on what sits behind them. Where text sits on one,
  use an explicit color.
- A dark theme is designed, not inverted. It shows elevation with lighter surfaces rather than
  shadows.

## Motion and performance

- Animate named properties rather than `transition: all`. Use the least complex tool that
  satisfies the interaction; a CSS transition does not require a motion dependency.
- Do not move content being read or frequently operated just to decorate it. Test interruption,
  repeated input, reduced motion, and pointer differences for changed animations.
- Measure reported or observed lag on the real interaction using the
  [browser performance procedure](../../frontend-design/references/browser-perf.md). A CSS property
  or library shorthand is a lead until the measurement shows its effect.
- Off-screen continuous work pauses. Use `will-change` only for a measured need. When
  hinting a transform or filter, check fixed descendants and overlay stacking because
  the hint can change both. Large blur surfaces and scroll effects need checks on the
  supported devices.

## Sources

Adapted from Vercel's [Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines),
Jakub Krehel's [interface skills](https://github.com/jakubkrehel/skills), especially
`better-layout`, `better-typography`, and `better-ui`, and the typography and color rules of
Paul Bakaus's [Impeccable](https://github.com/pbakaus/impeccable). The adapted checks preserve project
authority rather than importing their exact style defaults. See the licenses alongside this
reference and the pinned sources in `SOURCES.md`.
