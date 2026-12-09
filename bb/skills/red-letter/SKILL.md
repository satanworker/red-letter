---
name: red-letter
description: Read, answer, add or resolve comments on a Markdown document in bb Docs (Red Letter comments). Use when a document has `<!--rl:` markup, when the user asks what the comments on a doc say, or asks you to reply to or leave a comment.
---

# Red Letter comments

People comment on Docs documents in bb's Red Letter page. The comments live in the Markdown file as HTML comments, so
you read them with the text and answer by editing the file. Get and save the file with `bb docs pull` / `bb docs push`
(the `docs` skill); an open editor picks your change up within a few seconds.

## Format

```md
The hub <!--rl:c1-->relays live sync<!--/rl:c1--> and nothing else.

<!--rl:c1
@satanworker 2026-11-01T10:12Z: Should this mention the OAuth exchange?
@imp 2026-11-01T10:20Z: Added a sentence.
-->
```

- `<!--rl:ID-->` and `<!--/rl:ID-->` wrap the commented text. The thread's block sits at the end of the file and starts
  with `<!--rl:ID` on its own line.
- A message is one line, `@login date: text`. Lines indented by two spaces continue it. Write `--&gt;` for a literal `-->`.
- `<!--rl:ID resolved` on the block's first line marks the thread resolved; markers and messages stay.
- Nothing inside fenced code counts.

## Rules

- Sign your messages `@imp` with the current UTC time, like `@imp 2026-12-09T18:05Z: …`.
- Reply: add your line just before the block's closing `-->`. Never edit or reorder other people's messages.
- New comment: pick a new ID (lowercase letters and digits, for example `k3x9q2`), wrap the exact text with the two
  markers, and append the block at the end of the file after a blank line. Don't put markers inside fenced code, and
  don't nest or overlap one thread's markers with another's.
- Resolve only when asked, or when your edit did what the comment asked: add ` resolved` after the ID and say what you
  did in a reply first.
- Mention someone with `@login`, using a login already seen in the file's comments.
- When you edit the document's text, keep the markers around the words they wrap. If the commented text goes away,
  leave the block and say so in a reply.
- `@imp` in a comment means it is addressed to you.
