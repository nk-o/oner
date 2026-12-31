# Oner design

The application lives in `ui/components/`. Use the tokens in `style.css` and `desk.css`, the controls
in `controls.tsx` and the same fields and menus (`fields.tsx`, `choose.tsx`) across the application.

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

## The project list on the left

The left rail lists projects in the team's order, which the workspace's owner sets, with what the person
moved for themselves by dragging or from a row's menu. It is one list, never the team's beside their own,
so no project stands in it twice. A move is only the person's: setting the order for everyone, and going
back to the team's, are in the menu under their face while there is a difference, and ask first. With no
order set, the list sorts itself until the first move: projects that wait, run or are next lead, then the
ones touched in the last two weeks. After it the list stays as it was left, only a project that has no
place yet joins its end, and the rest is kept under More. Projects outside groups come first, because
below a group's they would read as part of it. The list starts as a 64px rail of logos and has no
border; its edge shows only under the pointer and drags out to names, between 208 and 380px. Every item of
the rail, a folded group, the notes button and the person's face included, is the same 40px square, 2px
from the next. A red dot means the project waits on a person, a blue ring that an agent works in it; the
tooltip says how many wait, never the list. A small lock after the name means only the person sees the
project; one shared with some of the team has none, and its details name them. A group and More carry the mark of what is inside them, so
nothing out of sight waits unheard. At 760px and below the project list is a drawer.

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
that out from the links, so nobody keeps a second list. The links have no kinds; Products draws them on one map.

## The page and its right sidebar

Today, Backlog, Documents and History show one project, a group or all projects. Opening a record
replaces the list with a page. The list, the record and the input share an 800px reading width.
Align the titles of projects, records and the unsorted pile. Keep a record's actions on one line:
as its page narrows, in a wide window too, the line leaves to its menu what that also holds, then
shows signs without words, and a long ID is cut before a button leaves the page.
Return to the same list, scroll position and selection on close. The keyboard goes to the text,
even when it loads later or when a dialog over it closes, then back to the row. Show the focus ring
only for keyboard navigation.
Ignore the second click of a double click that changed pages. Where room is short, a question's
text scrolls and its answers stay in sight. In a low window it waits at the end of a record that has
words not saved yet. A message never covers its answers.

One Details button controls one right sidebar (`beside.tsx`) across lists, archives and records.
Remember that choice on this device. The sidebar takes 312px when the middle can keep at least
700px, or 900px while notes are open. Otherwise it opens over the page for this visit. On a phone
the same contents fill a bottom sheet, with each card or field list in its own sheet above it.
Use a sticky 72px header, 16px side padding, 20px between sections and 13px quiet headings. Lines
are at least 36px tall with a 20px sign, a 14px name and a quiet value aligned to the right.

- On lists, lead with the logo, name, group and purpose. The project name copies its link. Faces
  filter by person. Backlog adds types, sorting and grouping. History offers Finished, Comments
  and Archive. Keep the sections below stable while filtering: current work, plans with progress,
  repositories, links, inherited and own rules, agent tasks and prompts for missing details.
  Groups and All projects show projects in rail order. Groups also show shared tools.
- The gear opens settings in place. Use the same `Manage` form for a group reached from either
  side. A local project says where edits stay and offers the move to Oner Cloud when available.
  Show who may change a group and which projects follow its rules. Hide unavailable actions.
- On a record, lead with the type artwork, ID and status or document section. Show a live session,
  document outline, priority, assignee, project, plan and subtasks where relevant. A document shows
  its status, priority and assignee only once they say something. A line that is cleared stays until
  the record is left, so nothing under it moves. Offer the last
  comment on the Task tab or when it scrolls out of view on a document, then links, dates and import details. What is made of a text
  that is still loading waits for it, with all that stands below, so no line jumps. Fold topic, area,
  milestone, labels and the import note together. Once no session is live, the end names the
  executor: Done by on finished work, Worked on by on any other. Fields save at once. Title and
  description keep Save changes and a draft.
- When the sidebar has no column of its own, return the name and filters to the list and the
  record controls to its page, where a document's status replaces its section once it says
  something. Never show a second copy beside an open column.
- Above 760px open menus and cards to the left of the sidebar at one common edge, level with their trigger.
  Shift up only to fit, and stay in the window with Save in sight when the window gets low. Why a form
  was refused, and what a search found, come in sight by themselves. Only status and rows that
  unfold in place need a down arrow. Dismiss
  one layer per outside press or Escape. A card or a form with unsaved words stays in sight and
  blocks other cards and the search, even when the window changes size. The text of a record and a
  new subtask hold nothing back, because they wait on their record until the person returns. An open
  list keeps its line in sight the same way as a card.
- A record opened from the sidebar gives the keyboard back to the line that led to it, in sight.

Settings opens in a single column up to 560px wide. Fit the content, scroll after 84% of the
window height, and take a link to a section straight to it. Keep the close button in reach.

Every action answers at once. A change, a new record or a comment shows before it is saved; a
refusal takes it back, says why and returns the words to their form, but never over what the person
went on to. A group deleted from its own page stays until it is gone, because the page goes with it.
A team record opens with its title and fields while its text is read.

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
- Changes an agent proposes wait beside the new records, and in Today for the person asked to
  decide. They open together, grouped by what would change. Each row gives the reason and what
  is new since the last refusal. Accept or reject one or a whole group. Undo puts back the old values, or
  brings back a rejected proposal. A task that changed meanwhile is left as it is, and says so
  until dismissed or the review closes.
- What an agent changed itself, a task closed by a merged pull request or a plain duplicate, is a quiet line at the end
  of Today for the person it worked for. It opens the same list with one button on each row, Undo.
- Picking the artwork selects a row, and the input turns into actions for the picked ones. They wait
  while a record is open. Picking a type filter makes the input add that type.
- A right click on a record opens the same short menu as its button: what to do next, status,
  priority, assignee, project, links, Drop. On one of several picked rows it changes them all. Rare
  fields stay in More. A project in the rail has its own menu. Text, inputs and other
  links keep the system's menu.
- Every change made from a list or a card's field offers Undo, and so does a record just added and a link,
  a rule or a repository taken off a project. An Undo that would take newer words along goes away while
  they are saved and comes back when they are refused.
- Documents stand in the project's own sections, in the order people and agents gave them, an empty one
  too. A new section is made once it has a name. It is renamed in place, moved by its heading or from its
  menu, and filled by dropping a document on it or from the document's menu. Deleting one leaves its
  documents under No section, last. Inside a section the latest changed lead until a person puts a document
  somewhere, by dragging or from its menu; after that they stay as they were left, and a new one comes on
  top. None of this changes when a document was last changed.
- A record only the person sees carries a small lock on its type artwork, in every list, on its page and in
  search. Its menu offers Show only to me or Show to everyone only to someone who may change that, and never on this
  computer's own records, which nobody else sees anyway.
- What is dragged in a list goes along as a small chip with its name, and what it leaves behind fades. A
  line shows where it lands, a filled section that it goes inside. Where it stands already nothing shows.
- History groups finished work and the last 30 days of comments by day. Without the sidebar the
  archive link stands at the end. Restore stands on an archived record. Search lists the archive last.

Lists show main tasks. A subtask folds into a main task listed with it and stays a row of its own
only when it waits on a person or someone else owns it. The main task shows a small ring with
done/total that opens its subtasks, and stays in reach while the row's actions show.

## Product

Products, over all projects, is a map of the products, and Product the map of one. Both are the same
board (`board.tsx`): cards in columns that fit the window, each with its counts, never a list of
titles, so that the links stay the thing to see. At rest only the strongest links between neighbours
are drawn, and the board says so. Pointing at a card previews its links and a press holds them, because
what it is linked with may stand further down the page. The held card leaves the rest faint: purple
is what uses it, dark grey what it uses, with a line of its own for each way, and each neighbour says
in a few words what for. The same words stand in the sidebar, where a line goes on to that neighbour;
without a sidebar they stand under the board, and on a phone, where no lines are drawn, in the card. A
second press or the arrow opens it, Escape or a press beside lets go. Neither pointing nor holding moves
the other cards. A line never runs behind a card: it takes the gaps between them.

Inside a part, what uses it stands on the left and what it uses on the right. Picking a task leaves
only what it touches, in purple. Features answers what people can do now, with what limits, and what is
only planned. Growth answers where the work goes: a row of 12 weeks for each part, or for each product, on
one scale, the busiest first, with the changes of the last 4 weeks, what is new this week and what is planned
in numbers at its end. The bars show the course of the work and are pale, so what matters in them is also said in numbers.
A few sentences above say what stands out. Each follows from a rule, never from a model, names the numbers it
rests on, and says nothing of the time before agents sent changes. The sidebar keeps the course and what must stay true, not instructions for agents.

Where there is a map, the backlog starts grouped by part. A task stands once, under what it is
about, and so does a subtask about something else than its main task. Its other parts show as small signs, the first thing to go when room runs out. Narrowing
to one part brings the tasks that only touch it back under a heading of their own. Picked on the page, a
part leaves the keyboard on the chip that names it; picked in Details, on the button that opens them.

## Task discussion and chats

Task and Discussion share the middle column and the same sidebar. Center the switch in the header;
when actions need the room, give it a second line. Keep the editor, its undo stack and the comment
draft across switches. Discussion opens at the latest reply and follows new replies until the reader
scrolls up. Count replies separately from notes. Mark the writer's avatar with the model logo when
an agent wrote for them. Group consecutive notes for the day on a quiet centered line, with stacked
faces and logos. Open the notes together in a searchable popover. Documents keep their discussion inline.

Chats opens from the project rail. Show team channels and direct conversations, never an automatic room
per task. On a phone, show the conversation or the list, one at a time. Keep the feed chronological, with
34px avatars and 42px navigation rows. Group successive messages from the same person and agent up to two
minutes apart, stopping at a new day or the unread line. Use local time, preceded by Yesterday or the date
for older messages. The space between two people stands outside the rows, so the fill under the pointer is
as tall as each message. Every message has the same signs for what is done most: a white bar that hangs over
its upper right edge on hover and keyboard focus, and stays in sight while a long message scrolls. More and a
right click open one menu that names everything, with the reactions in a row on top. A link and text the
person has selected keep the system's menu. On a phone that menu is a sheet named by the message, which also
says who reacted. However many people did, their names scroll in a place of their own and the lines stay in
sight. With a mouse in a narrow window the signs stay over the message, and More opens that sheet. The
people offered after an @ stay a small list over the input, because the person is typing. A toast stands
over the input of the conversation, and over the way to its latest message.

Nothing in a chat waits for the server. A message stands in the feed from the press on Send and the input is
free for the next one; only one that takes longer than a second fades. A refused one stays at the end with the
reason, Send again and Delete, also after a reload, because by then the person may be writing something else. A
conversation seen before shows at once while it is read anew, and a thread shows the message it starts with.
Send always goes to the end; what it passes over on the way stays unread until the person has looked. A jump
to a message that is not loaded yet fades the feed until it comes. An open menu keeps its place and its lines,
whatever arrives under it.
Earlier messages come as the reader nears the top. The message being read, or the one pressed, stays where it
is when others change or the column gets narrower. Letters typed over the page go to the input.

Reply quotes a message in the same feed. Reply in thread opens the original and its replies beside
the feed, or in its place on small screens. Show recent faces, reply count and unread replies below
the original. Keep each draft and read position in its own conversation. Sharing prepares an editable
draft. A task card opens Discussion and returns to the same chat. Replies under the card stay in chat.

Start hands a task to the person's own agent (`start.tsx`): it opens the agent with the prompt filled in, and the
person sends it there. It stands on a task card in chat and where a task keeps its prompt button, names the agent
picked last and keeps the others in its menu. A project with several repositories asks once which one, and the menu
changes it. While an agent works, everyone sees whose it is and for how long: on the card in place of Start, in the
sidebar, and without one on a line over the title. The card also shows what the agent asks, with the ready answers,
then the answer and who gave it, and on closed work or in review the result in one line. Anyone answers, but only the agent's owner
gets Continue, in the place of Start: it opens the session that asked and copies what to tell it, or only copies when
the session has no address. The others read on the card who continues. A closed task, one that waits on an answer and a document offer no
Start. On a page narrower than 800px it is one round button that opens the menu, so the line of a record keeps its
status, Mark done and More actions.

Once the person has connected Amp, Start runs Amp or Claude Code there itself, and the menu keeps the others as Open.
The conversation is a third tab, Agent, between Task and Discussion (`run.tsx`). It is the person's own and shows only
on tasks where an agent of theirs works or has worked. It opens the moment they press Start, before Amp has answered,
with the prompt they sent. Their words stand at the right in a soft bubble, the agent's across the column under its
name, and what others or automations wrote is quieter behind a line. Tool calls are one line that counts the steps.
The input at the bottom writes to the agent while this tab is open and shows its logo, with Stop beside Send, as large
as it, while the agent works. `N` still turns it to something new. A refused start or message says why, next to what
helps: Try again, Connect Amp or Open in Amp, and a refused message returns to the input. A failed start takes no
earlier conversation away. Several picked tasks start one by one from where the person is; those that need a
repository choice first are left out, and so is one whose conversation the person has open by its turn. The
message names them and the ones refused.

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

## Phone sheets

At 760px and below, open menus, field choices, sidebar cards, notes, sorting, changes to confirm and
dialogs from the bottom. Keep the project list on the left for navigation. Use one description of each
list in `choose.tsx`. A sheet (`sheet.tsx`) fills the width and takes only the height it needs. One line
at the top names the record, field or project and has the cross, so what the sheet holds repeats
neither. Leave a grip above the scrolling part and room at the bottom for the home indicator. Buttons
are at least 40px tall, and a small sign takes touches on 44px.

A sheet stands on its lower edge, and what it holds stays under the finger. A message rides on the upper
edge, over the grip, and moves nothing as it comes and goes. It grows up to the edge of the window and
only then down over the heading, where it leaves the cross free. A longer reason scrolls and fades where
it goes on, so what is being typed stays in sight. In a low window it is a single line above that. In
sorting the answers stay at the foot, and the task scrolls behind them. Changes to confirm take the whole
height from the start, and their heading counts what is left. As one is decided, those above it stay where
they are, at the end of the list too: only the next one may come under the finger. A line over them that is
no longer needed, such as Accept all, leaves its room. When the list changes by itself, because somebody
else decided or a refusal brings one back, the change being read stays in place: the one under the
keyboard, the pointer or the last press, or else the first in sight. The one under the keyboard stays in
sight as the window turns or shrinks. The list never stands empty while changes are left: once less than
half of the last one would stay in sight, it fills the window again.

Open another sheet over the first for a submenu. A choice closes every sheet of the menu at once. A swipe
down, a tap outside or Escape closes one layer, also when Escape is held, and returns focus to its opener;
when the page changes, what lay over it goes. Changes to confirm are there again on Back from one of their
tasks. The second tap of a double tap presses nothing that the first one opened, uncovered or put in its
place, on the next page either; what stood beside it and has not changed takes a quick press as its own.
Two quick taps on the same answer in sorting do count as two, for two tasks. Never dismiss a form with
unsaved words this way: it stays and says why, unless that would take an Undo or a Redo away. After a
press beside it with a mouse the keyboard is still in its words, and letters typed over anything open never
reach the input of the page. A name or an address of one line gives way to the cross, though not while
anything is being saved, and a longer text only to its own Cancel. Keep the form mounted, and the keyboard
in it, as a window becomes a phone's or grows out of it. Whatever is closed after that gives the focus to
the button that stands there now. Details without a form stand beside the page again as soon as the window
has room for them, with the focus on the same line.

Focus the part that scrolls, so keys scroll it, rather than a filter; only search opens with the
keyboard. Once a search or a filter has it, the sheet is as tall as the window, so the field keeps its
place whatever it finds. In a narrow window on a computer a sheet answers the keys a menu does: one
opened by Enter, Space or an arrow starts on its first line, the arrows, Home, End, letters and digits
move in it, and what is typed, with its spaces, goes to its filter or finds a name. Left and Right go
along the reactions to a message, Down and Up past them. A card starts on its first line too, and Tab
goes through it. Any other list with a filter starts in it there. Search opens over details, notes and
sorting too. While typing, keep the line above the keyboard whether the browser resizes the page or only
the visible part of it. The sheet itself reaches down behind the keyboard. In a low window that line, or
the first name a filter finds, comes before the heading, Save, the line with Back and the field for a new
note. The cross stays, beside what is typed. Where a phone on its side has no room even for the line, the
field lets go and a message asks to turn the phone.

## Notes

Notes are private. On a phone the button in the top bar opens a sheet, which closes with half a note
kept in it and stays closed after a reload. Elsewhere they are a small card at the lower left, beside its
button above the person's face. The card opens and closes with its button or its cross, has no pin, and is
still there after a reload. The page moves only by what the card would cover, so a wide page stays where it
is. Notes and the sidebar stand together only where both have room, otherwise the sidebar gives way until
the notes close. Under 1100px without a sidebar there is no room to give and the card lies over the page:
beside a message, above a question and the agent's cards, and under what is being written, the actions for
picked rows and the reason of a refusal. Where the page is too narrow or too low for both, it goes under
the message, the question and the cards too. The columns, or a record on a narrow page, take its place for
a while and leave its room to the sidebar.

## Unsaved edits

A quiet pill in the top bar names what stops edits from saving at all, such as a stopped server or an
ended session, and opens a list over the page when pressed, never by itself. Never put a notice above
the content. A change that did not save goes back and says why in the toast, and text that did not save
stays in its form.
On a record Save stands above the input from any place of a long text, and a toast on one line with it.
After a refusal the reason, Copy draft and Retry share a card there, which stands over a toast and quotes
only the start of long words that someone else saved meanwhile. The line being written keeps clear of all
that stands above the input, and the page does not move as the keyboard goes there.
On a phone the toast rides on the top sheet or sits above the profile in the project list. On a
computer it moves to the left of an open sidebar card. Never cover its text or Undo. If the person
tries to dismiss a form or a dialog with unsaved words, keep it open and say why. On a computer that
stands on the upper edge of the dialog, as on a sheet.

## Controls

A person has one name and one avatar everywhere, their account's when signed in. In Settings a click on the
avatar picks another picture, which shows and saves at once, without a dialog.

Use one menu list with signs before actions, separators between meanings and a check on the selected
value. Search projects and long lists of people. A record is given only to people who see it, and whoever
had it before keeps their name on it. The same field supplies the chip, submenu, selection
bar and keyboard action. Keep shortcuts active without printing them in menus or tooltips. They follow
the Latin letter that is typed, and the place of the key where the layout types another alphabet. They
act on the row that is lit, under the pointer or the keyboard, whichever moved last, a subtask too,
before the record that is open. A pointer that only rests where a record opened, or was scrolled, under
it means that record. When a finished row leaves, the next one under the pointer is lit and takes the
next key. While a form is being saved the letters do nothing. Use Base UI portals for floating controls,
short delayed tooltips and named actions. For the keyboard a tooltip opens only on Tab, not on focus that
comes back when a list, a card or a page closes.
A field that opens with words in it has the caret after them, in sight; later the caret stays where the
person left it. Keep a visible keyboard focus, a touch path for each action and Escape scoped to the
innermost open control. Long menus and long messages scroll within the window and long names wrap. Keep
the submit action visible above the software keyboard. Neither the second press of a double click nor a
key held down acts on what the first press put there, and Enter held on presses a button once.

Keep a status's name beside its icon in pickers and details, and to screen readers elsewhere. Group
To do, In progress, In review and Done first, then Needs decision, Paused and Backlog, then Canceled
and Duplicate. Only Done has a solid fill. Show an unknown status by name with the neutral icon. Use workspace names
only to tell matching projects or people apart, or to name the workspace an action involves when
several are connected.

Use Hugeicons for actions and Lucide for arrows, chevrons and angular symbols. Center vectors with
the text and adjacent tools.
