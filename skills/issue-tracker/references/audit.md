# Audit on request

When the user asks to go through the tracker and close what is done:

1. List the open issues in the scope the user named, else in the home.
2. Check each one's goal and checklist against the default branch and its merged pull
   requests. The verdict is done (every acceptance criterion is in the code), partial, not
   started, or obsolete (the code or a later decision made it moot).
3. Close each done issue with one sentence naming where it shipped. A partial one gets its
   ticks and one comment naming what is left. A not-started one gets no write. Obsolete is a
   judgement, so list those for the user and change nothing.
4. Check each closed issue's parent per [At the end of the
   session](writing.md#at-the-end-of-the-session), except a parent the audit judged obsolete.

Done when every listed issue has a verdict and each one closed was read back closed. The
report gives the count per verdict with links, and the obsolete list as a question.
