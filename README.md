# Vesper

**Live app:** https://vesper-production-df64036f.up.railway.app/ (Node server on Railway, Meko Cloud memory, Neon PostgreSQL).

**Recorded backup:** https://silizabusiness.github.io/vesper/ (static replay, with a link to the live app).

**Launch video (1:32):** [vesper-launch.mp4](https://github.com/silizabusiness/vesper/releases/download/launch-video/vesper-launch.mp4) on the [GitHub Release](https://github.com/silizabusiness/vesper/releases/tag/launch-video). A copy is in [`media/vesper-launch.mp4`](media/vesper-launch.mp4).

[![Vesper launch video](media/vesper-launch-thumbnail.png)](https://github.com/silizabusiness/vesper/releases/download/launch-video/vesper-launch.mp4)

Vesper is a synthetic ward board where the night nurse’s note becomes an approved ward rule that the next night applies to another bed, while each role still sees only what it should.


![Vesper memory vault: billing is stopped at the clinical glass](public/og-image.png)

What the night shift learns, the day shift already knows — and each person sees only what their role allows.

Vesper is a governed handover memory for a synthetic ward. A night nurse stores a decision in Meko. The day physician recalls it, and only medicine can approve it. Pharmacy can reuse the approved learning without opening the clinical chart. Billing is refused, and the refusal is written to an access ledger.

**Synthetic data only. Not for clinical use.**

ContextCon: Remember Everything — Yugabyte. Theme: Patient Context, Governed, with a decision-trace story for shared memory.

## What works

1. Seed the synthetic case P-001 into PostgreSQL and the Meko knowledge base.
2. Night nurse records “hold metoprolol: heart rate 51 < 55” as a clinical memory, inside a Meko conversation.
3. Day physician opens the handover and recalls that learning. The screen shows `learned_by: nurse-agent`.
4. Only the physician can promote. Another role is denied and the denial is logged.
5. The pharmacist, without the clinical chart, reads the approved learning from the collective datapack.
6. Billing is denied the clinical chart before any clinical content is returned. Billing can open the billing record.
7. Reconciliation flags potassium 5.9 mmol/L with spironolactone, and a missing INR for warfarin, citing the guideline.
8. **Why?** reconstructs the decision from the conversation turns, the memory, the cited rule, and the exact SQL value.
9. The access ledger stores role, agent, datapack, decision and reason. It can be exported with `artifact_put` and read back with `artifact_get`.
10. A measured comparison of the full night conversation versus the retrieved slice.
11. Timeline across night, day and the next night. A later heart rate of 62 bpm supersedes the earlier hold.
12. Reset restores the synthetic case.

Decisions are deterministic rules. No language model decides.

## Setup

Requirements: Node.js 22+, PostgreSQL, and local Meko on `http://127.0.0.1:7777`.

```bash
cd vesper
npm install
createdb vesper_app   # once
npm start
```

Open http://127.0.0.1:4790

```bash
npm test
npm run build
```

Environment overrides: `PORT`, `PGDATABASE`, `PGHOST`, `PGUSER`, `MEKO_URL`, `MEKO_TOKEN`. If `MEKO_TOKEN` is unset, the server reads the local token with `meko token` and does not print it.

## Architecture

```
Browser
  │
Vesper server (Node / TypeScript) — role gate
  ├── Meko
  │     ├── clinical datapack     nursing + medicine
  │     ├── pharmacy datapack     guideline for reconciliation
  │     ├── billing datapack
  │     └── collective datapack   approved learnings
  │     memory, conversations, knowledge base, promotion, artifacts
  └── YugabyteDB 2024.2.9.1 · YSQL
        patients, observations, medications, decisions, access ledger
        PostgreSQL 17 remains an optional fallback (VESPER_DB=postgres)
```

Local development uses Meko open source and YugabyteDB 2024.2.9.1, YSQL on port 5433. The UI shows the live engine string from `SELECT version()`.

YugabyteDB 2025.2.9.1 was tried first and could not start on this machine: `initdb` failed with `invalid locale name "en_US.UTF-8"`, and after generating `en_US.utf8` the bootstrap still died with a segmentation fault in `libyb_pggate.so`. YugabyteDB 2024.2.9.1 started and holds the schema and ledger.

PostgreSQL 17 is only an optional fallback: `VESPER_DB=postgres npm start`.

Start YugabyteDB:

```bash
/workspace/tareas-pago/contextcon-yugabyte/yugabyte/yugabyte-2024.2.9.1/bin/yugabyted start \
  --base_dir=/workspace/tareas-pago/contextcon-yugabyte/yugabyte/data24 \
  --advertise_address=127.0.0.1
```

Meko promotion moves a memory into the collective memory and knowledge base of the **same** datapack. Vesper also copies the approved text into a separate collective datapack, so pharmacy can read it without clinical access. The role gate is in the Vesper server. Local Meko uses one user, so this project does not claim that local Meko isolates users from each other.

## Memory vault

The Handover screen opens with a Three.js vault: four large smoked-glass chambers in titanium frames, ordered clinical, collective, pharmacy, billing. The promotion gate stands in the gap between clinical and collective. Amber shards are the memories stored in `memory_records`, and each chamber label carries a count badge. Animations run only for new rows in the access ledger, and each event label names the role and the action:

- night nurse write → a shard appears in the clinical chamber
- day physician promotion → a shard travels through the gate into the collective chamber
- pharmacist read → an amber beam leaves the collective chamber toward pharmacy
- a denial → a beam leaves the requesting role's chamber, hits the clinical glass with a red-amber impact, and the label reads `DENIED · ledger #N`

`prefers-reduced-motion` skips the motion and keeps the final state.

The header and favicon use the compact mark `public/vesper-mark.png`. The earlier lamp scene remains as `public/vesper-logo.png`.

## Screenshots

| Night nurse | Day handover |
| --- | --- |
| ![Night nurse](screenshots/01-night-nurse.png) | ![Day handover](screenshots/02-day-handover.png) |

| Billing denied | Why? |
| --- | --- |
| ![Billing denied](screenshots/03-billing-denied.png) | ![Why](screenshots/04-why.png) |

## Benchmark

Measured on 29 Dec 2026 on this machine, after a fresh reset, 5 runs.

| Mode | Average tokens | Average latency |
| --- | ---: | ---: |
| Without shared memory: full night conversation | 618 | 6.6 ms |
| With shared memory: `context_search` slice | 244 | 134.0 ms |

The retrieved slice used about 60.5% fewer tokens than the full conversation: (618 − 244) / 618. Retrieval was slower than reading the stored conversation. That latency difference is reported, not hidden.

Method: each run rebuilds the full night conversation with `conversation_get` and retrieves a slice with `context_search` for “night nurse held metoprolol heart rate”. Tokens are counted with gpt-tokenizer, o200k_base, on the exact text that would be passed onward. Latency is wall-clock time of that retrieval. No language model is called. Meko’s own `token_savings` field is not substituted for this count. An earlier run in the same session returned 317 tokens for the slice on most repetitions, so the slice size depends on which chunks `context_search` returns.

## Recorded static demo

`static-demo/` replays a recorded trace captured from a real run. It is the backup at https://silizabusiness.github.io/vesper/ and links to the live app.

## Limitations

- Data is synthetic and not for clinical use.
- The role switcher is a demo control, not a login. Authorization is enforced on the server for the selected role.
- Local Meko is a single user. Separation between roles is enforced by Vesper, plus separate datapacks.
- The relational store is YugabyteDB 2024.2.9.1 YSQL. The newer 2025.2.9.1 build crashed during YSQL initialization on this machine.
- Shared-memory retrieval saved tokens and cost more latency in this measurement.
- The public live demo runs on Railway with Meko Cloud and Neon PostgreSQL. The relational schema is the same SQL used on local YugabyteDB YSQL.
- Meko Cloud promoted memories cannot be deleted through MCP. Vesper promotes a learning only when the same text is not already promoted, so repeated resets do not pile up duplicates.
- If Meko Cloud refuses a call because the free allowance is exhausted, the server answers that call from the recorded trace and the page shows a small "Recorded" label.


## Clinical framing

The day handover is presented with the I-PASS structure: illness severity, patient summary, action list, situation awareness, and synthesis by the receiver. Billing sees synthetic charge codes only, not clinical notes, which follows the minimum-necessary idea used in role-based access. The access ledger records allowed and denied attempts. This is a synthetic demonstration, not a certified HIPAA implementation, and it is not for clinical use.

## Hosted server

Local Meko stays the default at `http://127.0.0.1:7777/mcp`. For Meko Cloud set `MEKO_URL` and `MEKO_TOKEN`. The server does not start a local Meko process.

Database:

- Default: YugabyteDB YSQL on `127.0.0.1:5433`, SSL off.
- `VESPER_DB=postgres` uses PostgreSQL, including a hosted Postgres endpoint.
- `DATABASE_URL` overrides host settings when set.
- `PGSSLMODE=require` enables TLS. `PGSSLREJECTUNAUTHORIZED=false` skips certificate verification. `verify-full` verifies the certificate.
- `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`.
- `PORT` and `HOST` (default `0.0.0.0`).

On startup the server creates the schema and the four datapacks if they are missing, and leaves an existing synthetic case in place. Reset reuses the four datapacks already stored in the database instead of deleting and recreating them, and repeated identical Meko searches are served from an in-process cache, to spare the free allowances. `GET /health` returns `{ "ok": true }`.
