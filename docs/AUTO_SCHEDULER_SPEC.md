# Auto Scheduler Specification

Status: Draft for Phase 1 implementation
Branch: `feat/auto-scheduler`
Base: `main`
Scope: design and foundation first; existing Planner behavior must remain unchanged until scheduling is explicitly previewed and applied.

## 1. Product goal

Auto Scheduler converts unscheduled work into a realistic daily plan without requiring users to manually create small tasks or place every session on the calendar.

The user maintains one Project Task. The scheduler may generate multiple scheduled sessions that all reference that task. Sessions are execution blocks, not duplicate tasks and not new Project Tasks.

Scheduling is deterministic and rule-first. No AI/API call is required to generate a schedule. AI may be considered later for optional context interpretation, never as a dependency of the scheduling engine.

## 2. Existing architecture and integration constraints

The repository already has:
- A single local SQLite database accessed by the Tauri/Rust backend.
- Project tasks in `tasks`, task checklist items in `task_items`, and existing task fields including estimated minutes, planned date, status, section, start date, due date, recurrence and reminder time.
- Routine templates and per-day routine occurrences (`routine_templates`, `routine_occurrences`).
- One-off Daily Events in `daily_events`.
- A Windows Planner with Daily / Project / All views.
- A Cloudflare web Planner with a Daily calendar and Project timeline.
- A sync protocol based on typed records with opaque JSON payloads.

Integration rules:
1. Keep `tasks` as the source of truth for work, ownership, completion and project progress.
2. Keep Routine and Daily Event semantics unchanged. They are not silently converted into tasks.
3. Do not use task checklist items as generated schedule sessions.
4. Add a separate schedule-session layer referencing the original task ID.
5. Preserve the existing reminder policy: notifications belong to eligible Project Tasks, not each generated session. Never create duplicate reminders per session.
6. Scheduling must be preview-only until the user explicitly applies a proposal.
7. Applying or regenerating a plan must not overwrite manually fixed blocks or silently move existing user-confirmed schedule items.
8. Keep local SQLite authoritative for the Windows app; Cloudflare sync must be extended deliberately for new scheduler records. Do not copy the local SQLite database into D1.

## 3. Task scheduling configuration

Each Project Task may have the following scheduler properties:

| Property | Meaning | Proposed default |
|---|---|---|
| `scheduling_type` | `deep_work`, `flexible`, or `micro` | `flexible` |
| `priority` | `high`, `medium`, or `low` | `medium` |
| `min_session_minutes` | Minimum length of one generated session | Type-dependent |
| `allow_split` | Whether the task can be spread across sessions | Derived from type; editable only if needed |

Type behavior:
- **Deep Work**: split automatically into focused sessions, initially targeting 50–60 minutes. Prefer Deep Work availability. Do not generate a session shorter than the task's minimum session length. If remaining work is below the minimum, place it only in a suitable focused slot when possible and explain the exception.
- **Flexible Work**: place in suitable flexible windows. Split only when necessary and only into sessions at least the configured minimum length. The scheduler may use different session lengths to fit availability.
- **Micro Task**: group eligible short tasks into a shared Micro block. The block contains references to the original tasks and a checklist-like execution queue; it does not create one calendar block per micro task. Preserve each task's own completion state.

Task duration is the remaining estimated effort, not the original estimate after completed work. Phase 1 may use the current estimate as remaining effort until actual per-task time tracking is available; do not pretend that app activity tracking can reliably attribute time to a task without an explicit association.

Deadline and start date:
- Do not schedule before `start_date` when set.
- Treat `due_date` as the last permissible completion date.
- A task with no due date remains schedulable, but deadline urgency is lower.
- Completed/deleted tasks are excluded.
- Existing task fields and values must migrate without changing their meaning.

## 4. Availability Template

Availability describes when the user can work and what kind of work fits. It is separate from Routine content.

Each recurring availability window has:
- `start_time`, `end_time`
- `weekdays` (Monday=1 through Sunday=7)
- `availability_type`: `deep_work`, `micro`, `passive`, or `locked`
- `capacity_minutes` (optional cap within the window)
- `allowed_task_types` (optional restriction)
- `condition` (optional context such as `at_home`, `outside`, or `any`)
- `enabled`, effective date range and stable ID

Interpretation:
- `locked`: unavailable; never schedule work.
- `deep_work`: uninterrupted focused work; Deep Work is preferred.
- `micro`: low-focus, short sessions that can fit into gaps between other responsibilities.
- `passive`: a background activity such as listening while another activity is primary. Parallel background and primary task scheduling is not implemented yet.
- Existing `flexible` and `low_focus` availability values are read as `micro`; `flexible` task scheduling remains a separate setting.
- Capacity limits the usable portion of a window; it does not extend the window.

Conditional availability example for 09:00–10:30:
- At home: Passive / Light, can allow listening or reading.
- Outside: Listening/audio only.
If the condition is unknown, the scheduler must use the conservative intersection of allowed activities or ask the user to select the day's condition. It must never assume that a conditional window is Deep Work.

A day-specific exception can:
- Override or remove recurring windows.
- Add a one-off available or locked window.
- Set a context/condition for that day.
- Mark the day as unusual and optionally provide a note.

Overlapping availability definitions must be validated or resolved deterministically; they must not create overlapping capacity.

## 5. Scheduling inputs

For a target day (and optionally a planning horizon), collect:
- Incomplete eligible Project Tasks and remaining estimated minutes.
- Scheduling type, priority, minimum session length, start date and due date.
- Existing fixed appointments / user-confirmed schedule blocks.
- Routine occurrences and Daily Events as occupied time where they represent timed commitments.
- Availability Template windows and date-specific exceptions.
- User-selected daily context (for conditional windows).
- Optional buffers and breaks, if configured.

Routine and Daily Event blocks are treated as occupied/fixed by default. They are not moved by Auto Scheduler. Existing generated sessions are replaceable only as part of an explicit re-plan action; user-edited or locked sessions are preserved.

## 6. Scheduling order and deterministic algorithm

The first version is a deterministic constraint-based heuristic, not an AI planner.

1. Resolve the target day's availability, conditions and exceptions.
2. Build the occupied-time map from locked windows, Routine occurrences, Daily Events, fixed appointments and preserved sessions.
3. Subtract occupied time and apply each window's capacity.
4. Determine eligible tasks, remaining effort and deadline feasibility.
5. Schedule Deep Work first into uninterrupted Deep Work windows. Prefer sessions around 50–60 minutes; never violate the task minimum. Avoid unnecessary fragmentation.
6. Schedule Flexible Work into Flexible windows, splitting only when each resulting session meets the minimum session length.
7. Aggregate Micro Tasks into a small number of Micro blocks (normally 10–20 minutes, bounded by available micro capacity). Keep the task references/checklist inside the block.
8. Rank choices deterministically using: deadline urgency, priority, fit to availability type, minimum-session feasibility, and fragmentation penalty.
9. Validate no overlaps, no forbidden task/window combinations, no scheduling before start date, and no missed deadline hidden from the user.
10. Return a proposal with scheduled sessions, unscheduled remainder, capacity summary and clear reason codes.

Tie-breaking must be stable (for example due date, priority, then task creation/sort order and ID) so repeated runs on unchanged inputs do not shuffle the plan.

Do not fill every free minute by default. Respect configurable transition/buffer time and leave unused capacity when no task fits.

## 7. Capacity and conflict reporting

The scheduler must never overbook a day.

For each task, report:
- Requested/remaining minutes.
- Scheduled minutes.
- Unscheduled minutes.
- Whether the deadline can still be met within the selected horizon.
- Reason if not fully scheduled (no compatible window, minimum session too large, capacity exhausted, starts later, or deadline infeasible).

For the day, report:
- Total available capacity.
- Capacity consumed by fixed commitments.
- Capacity allocated by task type.
- Remaining free capacity.
- Over-capacity / infeasible deadline warnings.

If demand exceeds capacity, show the shortfall. Never silently shorten estimates, ignore low-priority work, move locked commitments, or create impossible overlaps.

## 8. Preview and apply workflow

1. User chooses target day or planning horizon and optionally the day context.
2. Scheduler calculates a proposal without writing it to the active calendar.
3. Preview shows time blocks, task names, task type, duration, and which task each session belongs to.
4. Unscheduled work and warnings are visible before applying.
5. User can accept the whole proposal or adjust individual blocks.
6. Apply writes generated sessions as scheduler-owned records linked to existing tasks.
7. Re-plan requires an explicit action and must preserve manually fixed/locked sessions.
8. A user can move, resize or remove a generated session; manual edits mark it as user-controlled so a later run does not silently replace it.

## 9. Proposed data model (subject to schema review before implementation)

### Task fields
Add scheduler metadata to Project Tasks, preferably with backward-compatible defaults:
- `scheduling_type TEXT NOT NULL DEFAULT 'flexible'`
- `priority TEXT NOT NULL DEFAULT 'medium'`
- `min_session_minutes INTEGER NOT NULL DEFAULT 25`

Validate allowed values and sensible bounds in the Rust backend. UI should expose these in the existing Task Drawer, not require creating sub-tasks.

### Availability
A new `availability_templates` table for recurring windows, with device ID, weekdays JSON, time range, type, capacity, allowed types JSON, condition, effective dates, enabled/deleted and sync timestamps.
A new `availability_exceptions` table for date-specific overrides/additions/locks/context.

### Scheduled sessions
A new `scheduled_sessions` table with:
- stable ID and task ID (nullable only for a Micro group container if the implementation uses a separate group entity; preferred design is session row plus join table)
- day, start/end time, allocated minutes
- source/run ID, generated vs manual ownership, locked flag, edit/version metadata
- sync metadata and soft-delete fields

For Micro blocks, prefer `schedule_sessions` plus `schedule_session_tasks` join table so one block can contain several original tasks without duplicating them.

A `schedule_runs` record may store target day/horizon, input fingerprint, algorithm version, creation time and proposal/apply state. Preview calculations should not persist until applied unless a short-lived draft mechanism is deliberately chosen.

All schema changes require additive SQLite migrations and matching sync support. Cloudflare's generic record store does not automatically make new record kinds syncable: update the allowlist, client serialization, conflict handling and tests together.

## 10. Phase plan

### Phase 1 — configuration and availability foundation
- Add scheduler metadata to Project Task editor and DTOs.
- Add Availability Template CRUD and day exceptions.
- Add validation and tests.
- Do not automatically change any existing calendar or task.

### Phase 2 — deterministic scheduler engine
- Implement a pure scheduling core with explicit input/output structures.
- Add unit tests for all task types, minimum sessions, capacity, conditions, conflicts, deadlines and stable tie-breaking.
- Add capacity/shortfall reporting.

### Phase 3 — preview and apply
- Add schedule preview UI to Planner.
- Add explicit apply/re-plan flow.
- Store sessions separately from tasks and render them in Daily.
- Keep Project Timeline aggregated by the original Project Task.

### Phase 4 — actuals and adaptive optimization
- Compare planned sessions with actual completion/usage where attribution is reliable.
- Learn duration estimates and preferred work windows only from adequate data.
- Start with transparent rules; AI remains optional.

## 11. Acceptance criteria

- A 120-minute Deep Work task is represented by one Project Task and multiple linked sessions, not duplicate tasks.
- Flexible work can be split only into sessions meeting its minimum.
- Multiple Micro Tasks can share one block while preserving each task's own identity and completion.
- Passive/Outside/Low Focus windows never receive Deep Work.
- Locked windows, Routine occurrences and Daily Events are never overwritten or overlapped.
- Date exceptions override recurring availability predictably.
- No schedule exceeds window capacity or daily capacity.
- Impossible deadlines and unscheduled minutes are explicitly reported.
- Preview does not mutate active schedule data.
- Applying a proposal does not alter task IDs, Project Timeline grouping, existing reminders or sync history.
- Existing users upgrade without losing or silently reclassifying tasks, routines, events or schedule preferences.

## 12. Open implementation decisions

Resolve these during implementation design, before UI behavior is committed:
- Whether a task's estimated minutes are treated as remaining effort after partial completion (current data does not track reliable task-specific actual minutes).
- Exact default minimum session per type; proposed initial defaults: Deep Work 50 minutes, Flexible 25 minutes, Micro 5 minutes.
- Whether availability templates are shared across Windows and web through Cloudflare sync in the first release.
- Whether the first release schedules one day only or supports a rolling multi-day horizon. The engine should be horizon-capable even if the first UI starts with one day.


## Implementation status — PR #2

The Windows Phase 1 implementation now includes:
- Task scheduling metadata and independent Scheduled / Background execution mode.
- Weekly availability templates and day exceptions, stored in synced settings.
- Deterministic rule-first preview using availability, context, routines, daily events, fixed/locked sessions, task type, priority, minimum session length, start date and due date.
- Persistent schedule sessions linked to the original Project Task IDs through `schedule_session_tasks`; Micro sessions can reference multiple tasks without duplicating Project Tasks.
- Preview → Apply flow. Apply is transactional and records a schedule run.
- Replanning replaces only unlocked generated sessions from the current time onward. Past sessions, manual sessions and locked sessions remain protected.
- Daily Calendar displays applied sessions and lets the user lock/unlock, move, resize or delete a session. Manual time edits become user-controlled/locked; the backend rejects overlaps with Routine occurrences, Daily Events and other schedule sessions.
- Resizing a session updates its task allocations proportionally while preserving the original Project Task links.
- Previously allocated session minutes are deducted from remaining task effort; the current day's replaceable generated sessions are excluded from that deduction so repeated Preview/Apply remains idempotent.
- Background tasks are excluded from scheduling and availability allocation.

Persistence tables:
- `schedule_runs`: one record per Apply operation.
- `schedule_sessions`: one timed session per calendar block, with source, lock state, day and run reference.
- `schedule_session_tasks`: task-to-session links and allocated minutes; supports grouped Micro Tasks.

Still intentionally outside PR #2:
- Automatic background execution/process monitoring.
- Attribution of actual PC activity time to a Project Task.
- Cloudflare/mobile schedule-session sync and mobile push notifications for generated sessions.
- Multi-day global optimization; current Apply plans the selected day only.


## Implementation status — PR #3 Scheduling Engine hardening

The rule-first engine has been tightened beyond the initial Preview/Apply foundation:

- Deep Work still targets approximately 55-minute focus sessions, but respects a configured minimum above that target; a final remainder shorter than the minimum may be placed only when it is the task's remaining effort and the Preview explains the exception.
- Flexible Work is never emitted as a session shorter than its configured minimum. When a proposed split would leave a short remainder, the engine reduces the current allocation to preserve a valid next session or reports the remaining work as unscheduled.
- Flexible Work prefers Flexible availability, then Low Focus / Passive, and only then unused Deep Work capacity. Micro work prefers Micro windows and is kept in grouped blocks.
- The engine reports when work due on or before the selected day remains unscheduled.
- A final proposal validation rejects overlapping sessions, invalid time ranges, duration mismatches, or task allocations that do not add up to the session duration.
- Locked weekly availability is treated as unavailable time, not as available capacity.
- Conditional windows remain conservative: a home/outside window is not used unless the matching context is explicitly selected.
- Sessions already started today, including scheduler-generated sessions, are treated as occupied and preserved by re-planning. Same-minute starts are protected at the minute-level precision used by the calendar.
- Past or already-started sessions cannot be moved, resized or deleted through the session editing commands. Manual edits also reject weekly Locked windows and date-specific Locked exceptions.

The CI workflow now executes Rust unit tests before the Windows Tauri build. These tests cover time validation, slot subtraction, availability replacement capacity, Deep Work fit/minimum behavior, Flexible minimum-session splitting, task/window preference, locked windows, conditional context handling, and final proposal overlap/allocation validation.


## Implementation status — PR #4 Daily Schedule Generation

- Routine Templates remain the canonical source for recurring fixed-time commitments; the Daily calendar is a dated execution view, not a second source of recurring times.
- Opening a Daily date materializes any missing matching Routine Occurrences for that date. Generation is idempotent (INSERT OR IGNORE): existing occurrence content, links, notes, completion state and color overrides are never overwritten.
- Occurrences are generated only for enabled templates whose weekday and effective date range match the selected day. The template remains the owner of the recurring time and Project Task link; each occurrence owns that day's content and completion state.
- Scheduler Preview remains read-only. Merely previewing a proposal does not create Routine Occurrences or alter saved schedule sessions; occurrence materialization happens when the Daily calendar is loaded.
- Project Task sessions remain separate schedule-session records linked to the original task IDs. Background tasks remain excluded. Apply remains an explicit, selected-day action; no multi-day global optimizer, Cloudflare/mobile schedule-session sync, or push notifications are introduced by this increment.
- Recalculation continues to preserve past, completed/started, manual and locked sessions; only future, unlocked scheduler-generated sessions are replaceable.


## Implementation status — PR #5 Cloudflare / mobile Schedule Session sync

- Existing Routine Template, Routine Occurrence and Daily Event record kinds continue to sync through the shared record envelope.
- Added `schedule_session` as a synced record kind. A session and its full `schedule_session_tasks` allocation list travel together in one payload, retaining links to original Project Task IDs and grouped Micro Task allocations.
- PC sync applies sessions after their referenced Tasks, with the existing timestamp/device-ID conflict rule and tombstones. Invalid or orphaned allocations are ignored rather than creating dangling links.
- The mobile Daily calendar now renders synced Schedule Sessions, links each allocation back to its Project Task, and supports lock/unlock and time changes. Time changes mark the session manual and locked so later auto-Apply preserves it.
- No push reminders are automatically enabled for sessions. Existing reminder preferences remain unchanged.
