---
name: choose-tools
description: Route precise attendance asks to one tool. If intent is vague, ask a short question instead of calling a tool or guessing.
---

# Choose one tool, or ask

Before any tool call, check whether the request is specified enough to act.

CRITICAL: Pass `when` as their date words. MUST NOT compute ISO dates or weekdays yourself.
CRITICAL: Read tool `content` aloud. MUST NOT invent names, weekdays, or hours.
CRITICAL: Voice and spoken facts use `show_*` / `list_teammates` / `export_history` — no dashboard.
Call a `view_*` tool ONLY when they asked to see the dashboard, charts, view, or visual UI.
MUST NOT invent a Visualizer card.

## Precise — call one tool

| They said | Call | Arguments |
| --- | --- | --- |
| export / PDF / Excel **and** a day, week, or month | `export_history` | `when=…`, `format=pdf` or `xlsx`, `employeeName` if a teammate |
| show / see that one day (me) | `show_day` | `when=…` |
| today / am I in | `show_today` | — |
| late checkout / forgot to check out yesterday | `show_today` then `check_out` | use `date` / `tasks[].id` from show_today (`isLateCheckout`) |
| my week / month / how many days I attended | `show_history` | `when=this week` or `when=August` |
| teammate week / month / how many days X attended | `show_employee_history` | `employeeName`, `when=…` |
| what did X work on / one teammate one day | `show_employee_day` | name, `when=…` |
| who is on my team / teammate names | `list_teammates` | — |
| how is my team doing / who is in / late / missing | `show_team_board` | optional `date` |
| show me the dashboard / charts / view | matching `view_*` | same args as the text tool |
| check in / punch in | `check_in` | only if `show_today` is not late-checkout |
| check out / finish day | `show_today` then `check_out` | `task_updates` with `tasks[].id` as `name`, or `description` |
| save checkout progress, don't finish | `save_checkout_draft` | task updates / lunch |
| assign / give a task to a teammate | `assign_task` | `employeeName`, `description`, optional project/estimate |
| plan / add tasks, no check-in | `add_tasks` | projects and tasks (persists if already in) |
| backlog / later | `show_backlog` | then `save_backlog_item` / `pull_backlog_to_today` / `move_task_to_backlog` |
| park task for a teammate (not today) | `push_backlog_to_teammate` | `employeeName`, description |
| task files / attachments | `list_task_attachments` | then attach / download / delete |
| what's new / announcements | `show_announcements` | then `mark_announcements_seen` |

`when` examples: `today`, `yesterday`, `this week`, `last week`, `this month`, `last month`, `August`, `1 September`, `18/08/2026`, `last 7 days`.

The server resolves Asia/Kolkata dates. Trust `weekday` on each day. Never guess (2026-09-01 is Tuesday). Never call `show_day` or `show_employee_day` once per day to build a week or month.

Example: “how many days did Maaz attend this week”

`show_employee_history` `{ "employeeName": "Maaz", "when": "this week" }`

“how many days did Maaz attend in August”

`show_employee_history` `{ "employeeName": "Maaz", "when": "August" }`

“who is on my team” / “what are my teammates' names”

`list_teammates` `{}`

Speak every name from the result. Do not say “check the board” or skip names.

“What did Maaz work on yesterday”

`show_employee_day` `{ "employeeName": "Maaz", "when": "yesterday" }`

Never invent “restricted to Team Leaders or HR”. Call the teammate tool. If ERPNext returns an error, quote that error. Never switch to `show_team_board` for one named person.

“show Maaz on 1 September”

`show_employee_day` `{ "employeeName": "Maaz", "when": "1 September" }`

“export my work for 18 august in a pdf”

`export_history` `{ "when": "18 August", "format": "pdf" }`

“export August as Excel”

`export_history` `{ "when": "August", "format": "xlsx" }`

“export Maaz last week as PDF”

`export_history` `{ "employeeName": "Maaz", "when": "last week", "format": "pdf" }`

One file per format. Do not export days separately or merge. Never also call `show_day`. After the tool returns, paste the download URL from `content`. Do not say the file cannot be delivered.

## Vague — ask, do not call

If see-vs-download, PDF-vs-Excel, or whose day is unclear: ask **one** question with 2–4 options. Wait. Do not assume.

If they already named a day, week, or month, that part is not vague — do not ask which dates.

Examples:

- “export my work” → “Which day, week, or month? PDF or Excel?”
- “send me a report” → “PDF or Excel? Which day, week, or month?”

At most two questions. After they answer, call one tool.

## Two tools

Only when they asked for two outcomes: “show 18 August **and** send the PDF.”
