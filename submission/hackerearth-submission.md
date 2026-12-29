# HackerEarth Submission Draft — ContextCon: Remember Everything (Yugabyte)

## Project Title
Vesper

## Tagline
Governed clinical handover memory: your ward remembers what the night shift learned, and each role sees only what it should.

## Links
- **Live Demo (Railway + YugabyteDB Aeon + Meko Cloud):** https://vesper-production-df64036f.up.railway.app/
- **Launch Video (2:03, 1080p, -14 LUFS):** https://github.com/silizabusiness/vesper/releases/download/v2.0/vesper-launch.mp4
- **Public GitHub Repository:** https://github.com/silizabusiness/vesper
- **Static Recorded Replay (Backup):** https://silizabusiness.github.io/vesper/

---

## Problem Statement
At 7:00 AM shift change on an acute medicine ward, critical bedside context often walks out the door with the night nurse. If the night nurse catches a resting heart rate of 51 bpm on Bed 3 and holds morning metoprolol, that observation can get buried in scattered handover notes — risking a harmful dose on morning rounds or missing the same pattern on a new admission the next night. At the same time, hospitals cannot dump all clinical notes into one shared AI context window: billing clerks must never see clinical diagnoses or bedside notes, and informal notes must not become ward-wide rules without physician approval.

## Solution — What Vesper Does
Vesper is a 12-bed acute medicine ward board (Ward 4B, synthetic data only) with **governed shared memory across shifts**:
1. **Private Night Note (23:48):** The night nurse logs a bedside observation on Bed 3 (`HR 51 bpm, hold metoprolol`).
2. **Physician-Only Promotion (07:00):** On morning rounds, the day doctor recalls the night nurse's note and promotes it into an approved ward rule (`HR < 55 on a beta-blocker: hold and flag`). Non-physician roles cannot promote rules.
3. **Role-Gated Denial (Billing Blocked):** When Billing opens the patient registry or attempts to view a clinical chart, Vesper locks `AGE / SEX` and `DIAGNOSIS` before a single clinical byte leaves the server, returns HTTP 403 on clinical chart access, and writes the refusal to an immutable SQL access ledger.
4. **Automatic Protection (Next Night):** When Bed 5 arrives on a beta-blocker with HR < 55, Vesper flags it automatically, citing Bed 3's approved rule on the MAR and I-PASS handover.
5. **Deterministic Clinical Safety:** NEWS2 scoring, MAR dose holds, potassium/spironolactone and warfarin/INR safety checks run deterministically alongside governed memory.

---

## How YugabyteDB and Meko Are Used

### YugabyteDB (Aeon Serverless Postgres + YSQL 2024.2)
- **Live Hosting:** Hosted on **YugabyteDB Aeon (Serverless Postgres, PostgreSQL 19.0)** in GCP `europe-west1` over `verify-full` TLS using the Aeon CA certificate (`PGSSLROOTCERT_B64`).
- **YugabyteDB Compatibility:** Verified with the full 13-test integration suite passing 13/13 (0 failures) on open-source **YugabyteDB YSQL 2024.2.9.1** (`PostgreSQL 11.2-YB-2024.2.9.1-b0`).
- **Relational Store & Audit Trail:** Stores the 12-bed ward registry, vital observations, Medication Administration Record (MAR), clinical notes, orders/tasks, ward rules, and the immutable `access_ledger` recording every `ALLOWED` and `DENIED` access with role, agent ID, datapack scope, and policy reason.

### Meko (Meko Cloud)
- **Governed Memory Engine:** Stores night-shift observations in role-scoped clinical conversations (`nurse-agent`), handles morning recall for the day physician, enforces physician-gated promotion into collective ward memory, and powers bedside-cited retrieval (`"Ask the governed ward memory"`) across shifts without leaking clinical context to non-clinical roles.

---

## Measured Results & Verification Evidence
- **Context Efficiency:** Role-scoped retrieval reduces handover context from **618 tokens** (unscoped transcript) to **244 tokens** (**−60.5% context noise**) while catching **2/2** clinical near-misses and leaking **0 clinical bytes** to Billing.
- **Automated Tests:** **13/13 tests passing** on local open-source YugabyteDB YSQL 2024.2.9.1 (`npm test`, 18.3 s, 0 failures).
- **Live Verification:** End-to-end check on Railway + YugabyteDB Aeon + Meko Cloud confirms **11/12 beds occupied** before and after *"Play one night on Ward 4B"*, **0 console errors**, and **0 horizontal overflow** across mobile (`360×800`, `390×844`, `430×932`, `844×390` landscape) and desktop (`1440×900`).

*Note: All patient records are synthetic. Not for clinical use.*
