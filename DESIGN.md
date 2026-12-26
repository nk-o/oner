# Oner design

The application lives in `ui/components/`. Use the tokens in `style.css` and `desk.css` and the
shared controls in `controls.tsx` for work and settings.

## Direction

- Keep one light surface, local Geist at 15px and system monospace for paths and code. The one Geist
  file holds Latin, Cyrillic and Vietnamese, so text never changes font while a page loads; other
  scripts use the system font. Dark ink, quiet secondary text, almost no lines: space, section
  titles and soft fills separate things. Reserve color for the type of work, status, live work, what
  waits on a person, danger and focus.
- A person opens Oner now and then to see what matters. Today answers that; everything else is one
  step away and says so with a count, never with a pile.
- Every list uses the same row (`Row` in `list.tsx`): 42px high, 27px type artwork first, the title
  on one line, and at the end only what this list needs. No caption under a title. A row never
  repeats what its section already says.
- Hover, focus, selection and a visible scrollbar never move the text. A row's actions replace its
  end on hover and stay in view on touch.
- Section titles are 18px and dark, with a quiet count.
- `--lift` raises small controls, `--float` the input, cards and notes, `--shadow-menu` menus and
  `--shadow-lg` dialogs. Resting lists stay flat.

## Layout

The sidebar lists projects in the team's order, which the workspace's owner sets, with what the person
moved for themselves by dragging or from a row's menu. It is one list, never the team's beside their own,
so no project stands in it twice. A move is only the person's: setting the order for everyone, and going
back to the team's, are in the menu under their face while there is a difference, and ask first. With no
order set, the list sorts itself until the first move: projects that wait, run or are next lead, then the
ones touched in the last two weeks. After it the list stays as it was left, only a project that has no
place yet joins its end, and the rest is kept under More. Projects outside groups come first, because
below a group's they would read as part of it. The sidebar starts as a 64px rail of logos and has no
border; its edge shows only under the pointer and drags out to names, between 208 and 380px. Every item of
the rail, a folded group, the notes button and the person's face included, is the same 40px square, 2px
from the next. A red dot means the project waits on a person, a blue ring that an agent works in it; the
tooltip says how many wait, never the list. A small lock after the name means only the person sees the
project; one shared with some of the team has none, and its details name them. A group and More carry the mark of what is inside them, so
nothing out of sight waits unheard. Below 760px the sidebar is a drawer.

A group keeps projects together, a new one only for the person who made it, until the owner sets their
order for the team. Where names show it is a quiet heading without artwork. A gap follows only
projects, those of an open group or those outside groups; folded groups stand as close as projects do.
The name opens the four lists for all its projects at once, and the chevron beside it folds them. In the
rail an open group shows the logos of its projects between two gaps, and a folded one its own logo or its
letter, never small copies of other logos. A project dropped on a group goes in; dropped on another project it makes a group only after
resting there, so a move past it does not. A group's settings hold its logo, name, description and rules
for agents. The last two hold for every project the team keeps in it, wherever a person moved it, and
stand in each one's details. A group only one person sees has no rules, and the team's is read-only to all
but the owner. A group never changes who sees a project.

A project says which others it uses, each with a few words on what for. The link is kept once, by the one
that uses the other, which shows it back under Used by. A project never stands in the list twice: what more
than half of a group's projects use, and at least two, is behind Shared tools at the group's end. Oner works
that out from the links, so nobody keeps a second list. There is no graph and no kinds of links.

Four tabs hold every list, for one project, a group or all: Today, Backlog, Documents, History. The faces
beside them narrow any list to one person. The project's name opens its details: what it is for, what it
uses and what uses it, then rules for agents and repositories, folded with a count. Each line is changed
in its place. Name, logo, access and the move to Oner Cloud are behind the button beside the name, because
they are rarely needed. A group's name opens the same for the group.

A record opens on a panel that rises from behind the input, over its list, and Settings in a window.
The panel stands 32px out past the list at each side, which tells the two apart, and its text keeps the
list's edges. Both keep the list they were opened from, and the cross or Escape returns to it. Fields on
the panel save at once. Title and description keep Save changes and a draft. More details holds the rest.

People open records all day, so nothing else moves when one opens, gives way to another or closes:
the rows, the scroll position, the tabs and the input keep their pixels, and the record is laid out
in full before its first frame. Only `transform` and `opacity` play, 0.2s up and 0.15s down. Another
record takes the place of the open one at once. The list gets room at its end instead of scrolling
to the open row; one scrolled into that room glides down as the panel lowers or closes. The panel's
edge drags between three heights, kept on the device, and all the way down closes it. On a phone it
starts at its full height and covers the list. The keyboard goes to the record's text, which the
scroll keys move, and back to its row. The second click of a double click never reaches what came
under the pointer as a record opened or closed. Where room is short, a question's text scrolls and
its answers stay in sight.

Every action answers at once. A change, a new record or a comment shows before it is saved; a
refusal takes it back, says why and returns the words to their form. A team record opens with its
title and fields while its text is read.

## Today, Backlog, Documents, History

- Waiting on you leads: questions first, then Needs decision, then In review. One question lies open
  at a time with its ready answers, and an answer opens the next one.
- In progress shows a small spinner and the time only while an agent's session is live.
- Next is the person's own order, sorted by dragging or from the row's menu.
- When nothing waits, Today offers four tasks from the backlog instead of an empty page.
- The backlog is never a table. It filters by type artwork, groups by project, type, plan, assignee
  or status, or stands in columns by type. A row ends with a priority only when it is High or Urgent
  and with a status only when it is unusual. New records to sort wait behind one line and are dealt
  one at a time.
- Picking the artwork selects a row, and the input turns into actions for the picked ones. They wait
  while a record is open, and picking a row closes it unless words are being written in it.
- A right click on a record opens the same short menu as its button: what to do next, status,
  priority, assignee, project, links, Drop. On one of several picked rows it changes them all. Rare
  fields stay in More details. A project in the sidebar has its own menu. Text, inputs and other
  links keep the system's menu.
- Every change made from a list or a card's field offers Undo, and so does a record just added.
- Documents stand in the project's own sections, in the order people and agents gave them, an empty one
  too. A new section is made once it has a name. It is renamed in place, moved by its heading or from its
  menu, and filled by dropping a document on it or from the document's menu. Deleting one leaves its
  documents under No section, last. Inside a section the latest changed lead until a person puts a document
  somewhere, by dragging or from its menu; after that they stay as they were left, and a new one comes on
  top. None of this changes when a document was last changed.
- A record only the person sees carries a small lock on its type artwork, in every list, on its panel and in
  search. Its menu and More details say who sees it, only to someone who may change that, and never on this
  computer's own records, which nobody else sees anyway.
- What is dragged in a list goes along as a small chip with its name, and what it leaves behind fades. A
  line shows where it lands, a filled section that it goes inside. Where it stands already nothing shows.
- History shows the last 30 days by day. The archive is one quiet link with a count at its end, and
  Restore stands on an archived record. Search lists the archive last.

Lists show main tasks. A subtask folds into a main task listed with it and stays a row of its own
only when it waits on a person or someone else owns it. The main task shows a small ring with
done/total that opens its subtasks, and stays in reach while the row's actions show.

## The input and the agent

One input stays at the bottom of every page. On an open record it comments, and the switch at its
start, `N` or `C` turns it between a comment and something new. Its buttons stay at its lower edge
while the text grows, and the record ends above the agent's cards. Without an agent the person picks the type, the project and the
place; a project named in the text files it. With their own agent connected they only type. The
agent reads and proposes, the page saves. Each request gets a card above the input: what it is
doing, a question with ready answers, or what it did and why, with the project, priority and place
to correct and Undo. Before the page saves words others should not read, the card shows them whole
and asks. A finished card leaves by itself after 20 seconds unless it is in use. A failed one keeps
the words and offers Try again and Add as is.

## Notes

Notes are private, on a small card at the lower left, beside its button above the person's face; on
a phone the button is in the top bar. The card opens and closes with its button or its cross, has no
pin, and is still there after a reload. The page moves only by what the card would cover, so a wide
page stays where it is; under 1100px there is no room to give and the card lies over it. The columns, or a record on a narrow page, take its place for a while.

## Unsaved edits

A quiet pill in the top bar names what stops edits from saving at all, such as a stopped server or
an ended session, and opens a list over the page. Never put a notice above the content. A change
that did not save goes back and says why in the toast, and text that did not save stays in its form.
On a phone the toast lies over the open sidebar, and everywhere over the open details of a project or a
group, which stay open with a word about it while they hold text that is not saved.

## Controls

A person has one name and one avatar everywhere, their account's when signed in. In Settings a click on the
avatar picks another picture, which shows and saves at once, without a dialog.

Use the searchable picker for people and projects and the short select for fixed choices. Use Base
UI portals for floating controls, short delayed tooltips and named actions. Keep a visible keyboard
focus, a touch path for each action and Escape scoped to the innermost open control. Long menus
scroll within the viewport. Keep the submit action visible above the software keyboard.

Keep a status's name beside its icon in pickers and details, and to screen readers elsewhere. Only
Done has a solid fill. Show an unknown status by name with the neutral icon. Use workspace names
only to tell matching projects or people apart, or to name the workspace an action involves when
several are connected.

Use Hugeicons for actions and Lucide for arrows, chevrons and angular symbols. Center vectors with
the text and adjacent tools.
