# AI inquiry triage: accuracy test

Run 2026-12-04 with `gpt-6-luna` on 34 realistic, made-up inquiries (`scripts/triage-eval-samples.js`), using the same prompt and validation as the app. Re-run with `npm run eval:triage`.

| Field | Correct | Accuracy |
| --- | --- | --- |
| type | 32 of 34 | 94% |
| pillars | 33 of 34 | 97% |
| value | 25 of 34 | 74% |
| spam | 34 of 34 | 100% |
| owner | 31 of 31 | 100% |

Spam: 7 caught, 0 missed, 0 false alarms, 27 correctly passed. AI errors: 0.

Pillars count as correct only when the set matches exactly. Owner is scored against the staff member who usually handles that inquiry type (none for spam); samples without a clear owner are not scored for owner. Likely value is a judgement call, so expect the most disagreement there.

## Disagreements

| # | Field | Expected | AI |
| --- | --- | --- | --- |
| 6 | value | medium | high |
| 7 | value | medium | high |
| 8 | value | low | medium |
| 11 | value | low | medium |
| 14 | value | medium | high |
| 15 | value | medium | low |
| 20 | value | medium | high |
| 21 | type | other | donor |
| 21 | pillars | job-creation | none |
| 24 | value | low | medium |
| 25 | value | medium | high |
| 27 | type | other | business |
