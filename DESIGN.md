# Oner design

The application lives in `ui/components/`. Use the tokens in `style.css` and the
shared controls in `controls.tsx` for work and settings.

## Direction

- Keep one light surface, local Geist at 15px with a 1.5 line height, and system
  monospace for paths and code. Use dark ink, quiet secondary text, thin neutral
  borders and an open reading column. Reserve color for identity, work kind,
  status, danger and focus.
- Keep the header visible and align the reading column and bottom input. Home
  uses the narrower Stacks layout with two rows per project and an explicit
  expansion control. Lead with the kind, then the title, then the status.
  Project marks, round person initials and status icons have separate meanings.
- Use the same row for the same record in search, lists and filtered views.
  Row content aligns with its heading. Extend the hover fill equally on both
  sides. Hover, focus, selection and a visible scrollbar never move the text.
  Use transparent tracks and show thumbs only on hovered scrollable panes.
- Match T3 Codex elevation. Use `--shadow-sm` on controls, `--shadow-md` on a
  raised pane, `--shadow-menu` on menus and `--shadow-lg` on dialogs. Keep resting lists flat.

## Projects

Open records on their own pages. Put the editable title, description, materials
and discussion in the reading column. Keep status and ownership in a collapsible
right inspector with aligned values. Use the same pane for a project's purpose,
links, repositories and related projects. Fold provenance and relationships.
Collapse the pane on small screens. Keep the formatting tools off the page until
the reader selects text. Focus must not add a stripe or change the text inset.

Finished work leaves Completed for the archive 30 days after it closed. Keep the archive
one quiet link with a count beside Completed's first heading. Offer Restore on an archived
record and archive through Filed in. Search lists the archive last.

Use workspace names to distinguish matching project or person names, or to identify
the workspace involved in an action or group when several are connected.

Projects is the one list of projects: a group per Oner Cloud workspace, then On this
computer, in a project's task-list layout with the same title, group headings with a
count, and rows that hold the project mark and name only. Who can see a project shows in
its details. Signed out, a quiet sign-in panel stands in for team projects. A team project's details add its rules for agents, required
first, and its open agent tasks.

## Unsaved edits

One header line names what did not save on every page. It opens a list over the page
and never moves content. Below 645px of header width it keeps the icon and the number.
Use `--danger` only on its icon. Stay quiet while edits are offline and waiting, and show
nothing for an edit on its way. The line says All saved for a moment, then leaves.

Each entry names the record, what did not save, why, and one action that can help.
Offer Retry only when repeating can succeed. Discard waits six seconds for Undo and then
keeps the text as a draft on the record. Choosing the team version keeps the writer's text
the same way. Add a new sync state to this list. Never put a notice above the content.

## Controls

Use the searchable picker for people and projects and the short select for
fixed choices. Use Base UI portals for floating controls, short delayed tooltips
and named actions. Keep a visible keyboard focus, a touch path for each action
and Escape scoped to the innermost open control. Long menus scroll within the
viewport. Keep the submit action visible above the software keyboard.

## Project rows and actions

Use a 560px Home column with 22px between stacks. Give project links and
expansion counts neutral 36px pills with a 5px gap before the chevron. Rotate
the expansion chevron when the list opens. Use 31px type artwork and 17px
titles in 50px Home rows, 21px artwork and 15px titles in 48px project rows.
Keep a 14px gap and a 10px hover extension on both sides. On narrow screens
reduce the artwork and gap before reducing the touch target.

Work type leads. A 21px status icon ends the row. Keep its name available
on hover, keyboard focus and to screen readers. Use text alongside the icon
in pickers and details. A plan or date never substitutes for status. Only
Done has a solid fill. Needs decision and then In review lead Home and a project's
lists, because both wait on a person. Show an unknown status by name with the neutral icon.

Lists show main tasks. A subtask folds into a main task listed with it and stays a row of
its own only when it needs a decision or someone else owns it, with "Part of" and the main
task under its title. The main task shows an ink progress ring with done/total before the
assignee, counting every level. Hover, focus or a tap opens its open subtasks over the page;
finished ones stay folded.

Use Hugeicons for actions and Lucide for arrows, chevrons and angular symbols.
Center vectors with the text and adjacent tools, including the block picker
in the editor. Keep the composer round with a 28px radius, 7px inset and a
39px send button. Its shadow stays lighter than a floating menu.
