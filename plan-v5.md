# Vesper plan v5

Read again: rules-and-api.md and competition.md (29 Dec 2026).

Judging: Meko 30%, impact 25%, technical execution 20%, innovation 15%, presentation 10%. Best shared memory asks for agents that build on each other's learning, with a clear decision-trace story. People's choice rewards a demo a non-technical voter understands immediately.

## Rivals, restudied from competition.md

1. Gieok: strong memory loop and live demo, but one user and a local fallback.
2. LedgerMind: with/without comparison, but SQLite and no per-person permissions.
3. Second Case: strongest health visual, but outbreak signals, not a governed chart.
4. Patient Context, Governed: same three access levels, but no visual interface and no promotion into shared memory.
5. Lumen Desk / Already Solved: support desks, mock mode or no direct Postgres.

Gap we keep: one patient, four roles, a visible boundary, and a denial in the ledger.

## Changes

1. **View as** (Nurse, Doctor, Pharmacist, Billing). The same chart re-renders with locked rows and one reason line. Why it scores: theme 06 asks for access separation a judge can see. Impact and innovation. This is the core interaction.
2. **Without Vesper / With Vesper.** Without: the night note does not reach the day team, who are about to give metoprolol while the resting heart rate is 51 bpm. With: the hold is on the chart at handover. Why: impact, in plain clinical stakes. Labelled as a comparison scenario, synthetic.
3. **Ask the memory.** A question per role, answered from Meko with the source note and time. Billing asking for clinical detail is denied and logged. Why: Meko 30% and the shared-memory prize, because the day role uses what the night role stored. Static demo replays recorded responses.
4. **Desktop hierarchy.** Remove the duplicate role row and the date rail. Order: patient banner, story, chart, ledger. Why: presentation.
5. **Access ledger table.** Time, who, what, allowed or denied, readable on a phone. Why: audit walkthrough in theme 06, and decision trace for shared memory.
6. **How it works.** Plain diagram: night note, shared memory, each role's view, with Meko and YugabyteDB named. Why: technical judges and presentation.

Constraints: I-PASS wording, units (bpm, mmol/L), synthetic labels, 0 console errors, tests green, mobile 390 and 360, desktop 1440.
