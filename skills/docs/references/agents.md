# Lanes and models

A run of more than a few articles splits into lanes of subagents. Each lane gets a brief with the
run folder's path, the slugs it owns, the rules from the pilot or the user, and the command that
proves its part. Lanes that write different files run at once. Lanes that call the help center
share the platform's limits, as its file says under **Limits**.

## Which model does what

Work splits by what can go wrong in it. A mechanical step with a precise brief and a script or a
checksum behind it loses nothing on a cheaper model. A step that decides what a sentence says
does.

| Work | Model | Why |
| --- | --- | --- |
| Lookups: exact search, product references, reading into `live/<slug>.json` | cheaper | The search answers a complete list; nothing is judged |
| Uploading media and recording each URL in `images.json` | cheaper | The tool answers the URL; the brief says where it goes |
| Writing from `upload/`: edits, a file body, metadata, product references | cheaper | The scripts prepared every value, and each write is checked |
| Publishing and the platform's verify | cheaper | Both answer per article, and a failure names itself |
| Writing and updating articles | strongest | A writer reads the code behind each sentence and finds what the brief did not say: a default the inventory spells differently, a condition only the rendering code shows, a label that misleads |
| Fresh reader | strongest | Its value is the question a reader would ask and the brief did not foresee |
| Reading the writers' output before ticking `checked` | the session's own | It is the run's own check and is never delegated |

Choose per **Delegating** in `AGENTS.md`. Use `lead` for strongest, `build` for cheaper
work that writes and `light` for bounded read-only lookups. A cheaper lane's brief names the
exact tool calls, the files they read, and what to record, and stops at the first answer that
differs from the brief: a mechanical lane never decides what to do about one.

## The fresh reader at scale

Every article a run writes or changes gets a fresh reader, however many there are. A run of
many articles runs them in parallel, five at a time, one reader per article given that article
and its images alone, because a term another article defines would answer the reader's
question for it. The writer of a batch answers its reader's questions and the session reads the
answers.
