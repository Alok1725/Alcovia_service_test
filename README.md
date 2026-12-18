# Alcovia assistant tool layer

An HTTP service with the eight tools from [ASSIGNMENT.md](ASSIGNMENT.md). Built with Node.js and Express. Zod validates the arguments and also generates the JSON Schemas in `GET /tools`. Tests use Vitest and Supertest.

## Run

```bash
npm install
npm start          # http://localhost:3000   (PORT=8080 npm start to change)
npm test           # 397 tests: unit, integration, security, end-to-end
```

Requires Node 20+. Example call:

```bash
curl -s localhost:3000/tools/list_sessions -H "Content-Type: application/json" \
  -d '{"caller_id":"P014","role":"parent","args":{"student_id":"ST014","status":"upcoming"}}'
```

`GET /tools` and `POST /reset` return the same `{ ok, data }` envelope as the tools.

## How it works

`POST /tools/:name` runs `src/runTool.js` in this order: find the tool, check the request envelope, verify the caller's identity, validate the arguments, run the tool. All permission rules live in [`src/services/access.js`](src/services/access.js). Every per-student tool goes through `authorizeStudent()`.

The files in `data/` are never written. The only write is a line appended to `actions_log.jsonl`. State is the original data plus a replay of that log. As a result, changes survive a restart, and `/reset` simply empties the log and reloads. All writes are synchronous, so two simultaneous requests can't both pass the monthly-limit check.

## What I found in the data, and what I did about it

| Finding | Decision |
|---|---|
| `S057` is listed twice | Duplicates are removed at load |
| `S007` and `S008` are stored in UTC (`Z`); `S007` is 11:30 IST on the "now" day | Times are compared as real instants and every time is returned in IST (`+05:30`) |
| `S006` is in the past but still `scheduled`; `S009` is in the future but `cancelled` | Past or upcoming is decided by time, not status. `upcoming` means scheduled and not yet started |
| `internal_note` contains private notes ("do not share with family") and, in S010, a prompt injection | Never returned, to anyone. Responses use a whitelist of fields, as in `sample_calls.json` (no phone numbers, emails, `mentor_id` or `logged_by`) |
| Progress logs use `DD/MM/YYYY` dates (L006, L023, L042) and a lowercase id `st003` (L010) | Normalized at load, then sorted by date |
| ST011's name is `" aarav khanna"` | Trimmed. Name search ignores case, extra spaces and punctuation |
| ST015 has no roadmap | `not_found` ("no roadmap yet"), returned only after the access check |
| ST002's roadmap (updated 1 Dec) says "Build the first prototype" is `done`; log L057 (18 Dec) says it is still pending | The recorded status is returned with a `warnings` entry, so the model doesn't state it as fact |
| FAQ F002 vs F017 and F003 vs F018 are older and newer answers to the same question | Only the newest answer is searchable |
| F020 and F021 are `audience: internal` | Shown to coaches only |

## Decisions and assumptions

- **Access.** A teen can act only for themselves. A parent can act for a child only when the link appears in both `students.json` and `parents.json`. A coach can act for a student only when both `students.json` and `coaches.json` agree. If the files ever disagree, the narrower set of permissions applies. An unknown `caller_id` or a mismatched `role` (e.g. a parent id with role `coach`) gets `forbidden`.
- **Error codes.** `forbidden` means the caller may not act on this record. `not_found` means the id doesn't exist, or the data needed doesn't exist. `invalid_request` covers malformed input *and* broken scheduling rules; the message explains which rule. `needs_clarification` means the request is ambiguous. A refused reschedule says only "not permitted", so an outsider can't learn whose session it is. An unknown student id gets `not_found`. This reveals only that the id doesn't exist, never anything about a real student.
- **`student_id` may be omitted** when only one student is possible: a teen means themselves, and a parent with one child means that child. A parent with several children, or a coach, gets `needs_clarification` with their own students listed.
- **Rescheduling rules**, taken from the current FAQs: the session and the new time must both be at least 12 hours from now; at most 3 reschedules per student per calendar month, counted from the log (F017). No sessions from 30 Dec to 3 Jan, including a session that would run into 30 Dec (F016). No overlap with the student's other sessions or the mentor's bookings. Past, cancelled and completed sessions can't be moved. A time without an offset is read as IST (`meta.json` timezone).
- **"Now"** is always `meta.json`'s value. The system clock is never used.
- Unknown argument names are rejected, not ignored, so a typo like `studentId` can't silently fall back to a default.
- FAQ search is keyword matching with stemming and a short synonym list. It has a relevance floor (a minimum score, and at least a third of the query's meaningful words must match), so an unrelated or injection-style question returns `results: []` instead of a nearest guess. `list_students` and `get_progress` also return an empty list when nothing matches.
- The contract has no code for internal errors, so a server bug returns HTTP 500 with `invalid_request` and a generic message.
- ST013 (`paused`) and S068 (3 Jan, inside the winter break) are returned as recorded. Nothing in the data says to treat them differently.

## Tests

`tests/unit` covers time parsing, the access rules (on a fixture with deliberately one-sided links), the store and log replay, FAQ ranking, and reschedule-rule boundaries. `tests/integration` covers each tool over HTTP and replays every call in `sample_calls.json`. `tests/security` builds the expected permissions straight from the raw JSON and checks every caller × student × tool. It also checks that no response contains a phone number, email or internal note, plus targeted attacks such as role and id substitution and name-search leaks. `tests/e2e` covers multi-step flows, restart persistence, reset, and parallel requests. Tests use temporary action logs and check that `data/` is unchanged.

The time, access, store, tool and action tests were written before the code. The security matrix and the end-to-end tests were written afterwards, as verification. I checked that they can fail: breaking the teen rule on purpose made 108 of them fail.
