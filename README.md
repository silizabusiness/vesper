# Vesper

**Live app:** https://vesper-production-df64036f.up.railway.app/  
**Launch video (2:03, 1080p):** [vesper-launch.mp4](https://github.com/silizabusiness/vesper/releases/download/v2.0/vesper-launch.mp4) on [GitHub Release v2.0](https://github.com/silizabusiness/vesper/releases/tag/v2.0) (local copy: [`media/vesper-launch.mp4`](media/vesper-launch.mp4))  
**Recorded backup:** https://silizabusiness.github.io/vesper/

[![Vesper Launch Video v2](media/vesper-thumb-v2.png)](https://github.com/silizabusiness/vesper/releases/download/v2.0/vesper-launch.mp4)

> **Your ward remembers what the night shift learned. Each role sees only what it should.**

**Vesper** is a governed clinical handover board for **ContextCon: Remember Everything** (Yugabyte + Meko). A night nurse logs a bedside observation on Bed 3 (resting heart rate 51 bpm — hold metoprolol). On morning rounds, only a physician can promote that note into an approved shared ward rule. The next night, Vesper automatically flags Bed 5 and new beta-blocker admissions citing Bed 3. When Billing tries to view clinical data, Vesper locks the clinical fields before a single clinical byte leaves the server and writes the refusal to an immutable SQL access ledger.

**Synthetic data only. Not for clinical use.**

---

## Database & Hosting (Honest Architecture)

- **Live production database:** **Hosted on YugabyteDB Aeon (Serverless Postgres, PostgreSQL 19.0, `verify-full` SSL with Aeon CA certificate in GCP `europe-west1`)**.
- **Open-source YugabyteDB compatibility:** Full 13-test integration suite verified locally against **YugabyteDB YSQL 2024.2.9.1** (`PostgreSQL 11.2-YB-2024.2.9.1-b0`, 13/13 passing, 0 failures).
- **Important distinction:** YugabyteDB Aeon Serverless Postgres is Yugabyte's managed Serverless Postgres offering (PG 19 engine), not distributed multi-node YugabyteDB. Vesper's schema and SQL queries are verified on both YugabyteDB Aeon (live production) and open-source YugabyteDB YSQL 2024.2 (local test suite).
- **Memory engine:** **Meko Cloud** — role-scoped clinical memory recall, physician-gated promotion from private shift notes to shared ward rules, and knowledge-base retrieval with source bedside citations.

---

## Architecture

```
Clinician / Billing Browser (Desktop & Mobile 360px–1440px)
        │
        ▼
Vesper Node/TypeScript Server (Railway)
  ├── Role Policy Gate (Nurse · Physician · Pharmacy · Billing · Manager)
  │     └── Enforced server-side before clinical data leaves SQL or Meko
  ├── Deterministic Clinical Safety Engine
  │     └── NEWS2 scoring, MAR hold rules (HR < 55 on beta-blocker), K+ / warfarin checks, I-PASS handover
  ├── Meko Cloud (Governed Shared Memory)
  │     ├── Private clinical shift notes (nurse-agent)
  │     ├── Physician-only rule promotion -> collective ward memory
  │     └── Role-scoped retrieval with Bed 3 bedside citations
  └── YugabyteDB Aeon · Serverless Postgres (verify-full SSL)
        ├── Ward registry (12 beds, 11 occupied), vitals, MAR, notes, tasks, rules
        └── Immutable access_ledger (role, agent, datapack, ALLOWED / DENIED, policy reason)
```

---

## Measured Benchmark & Honest Latency

| Metric | Unscoped Shift Transcript | Vesper (Meko + SQL) | Delta / Result |
|---|---:|---:|---|
| Context tokens per handover | 618 tokens | **244 tokens** | **−60.5% context noise** |
| Clinical near-misses flagged | Manual review | **2 / 2** (Bed 3 & Bed 5) | Deterministic + cited |
| Clinical bytes leaked to Billing | Risk of leakage | **0 bytes** | `AGE / SEX` & `DIAGNOSIS` locked; HTTP 403 logged |
| Audit trail coverage | Partial | **100%** | Every read, promotion & denial persisted in SQL |

**Honest latency (freshly measured):**
- Local full test suite on **YugabyteDB YSQL 2024.2.9.1 + local Meko**: **18.3 s** for 13 end-to-end tests (0 failures).
- Live Railway → **YugabyteDB Aeon (`europe-west1`)** API round-trips (measured live): `/api/health` **231–363 ms**; `/api/state` **1.52–1.58 s**; `/api/patients?role=physician` **2.82–3.79 s** (reflects cross-region Railway ↔ GCP `europe-west1` `verify-full` TLS queries + multi-table clinical state assembly).

---

## Local Setup & Testing

### Prerequisites
- Node.js 20+
- PostgreSQL-compatible SQL database: **YugabyteDB YSQL 2024.2** (recommended) or **YugabyteDB Aeon (Serverless Postgres)**
- **Meko** (`meko serve` locally or Meko Cloud token)

### Run locally
```bash
npm install
npm run build

# Example with local YugabyteDB YSQL 2024.2 on port 5433 + local Meko on port 4770
export DATABASE_URL="postgresql://yugabyte:yugabyte@127.0.0.1:5433/yugabyte"
export PGSSLMODE=disable
export MEKO_URL="http://127.0.0.1:4770"
export MEKO_TOKEN="$(meko token)"

npm start
```

### Run the full test suite on YugabyteDB YSQL 2024.2
```bash
DATABASE_URL="postgresql://yugabyte:yugabyte@127.0.0.1:5433/yugabyte" \
PGSSLMODE=disable \
MEKO_URL="http://127.0.0.1:4770" \
MEKO_TOKEN="$(meko token)" \
npm test
```

### Hosted SSL configuration (YugabyteDB Aeon)
Set `DATABASE_URL`, `PGSSLMODE=verify-full`, and `PGSSLROOTCERT_B64` (base64-encoded Aeon cluster CA certificate) or `PGSSLROOTCERT` (path to `.crt` file).

---

## Verified Screens (Desktop & Mobile)

- Tested end-to-end on the live Railway deployment with **0 console errors**, **11/12 beds occupied** before and after *"Play one night on Ward 4B"*, and **zero horizontal overflow** across:
  - Mobile portrait: `360×800`, `390×844`, `430×932`
  - Mobile landscape: `844×390`
  - Desktop: `1440×900`

## License

MIT
