# SRV-03 and SRV-04: offline coding agent design

**Status:** Approved by the product owner on 27 December 2026. Both parts are built. Nothing here has run on the Dell yet.

An agent on the coding server that makes small code changes with no internet. It extends the [Offline Edition](SRV-02-OFFLINE-EDITION.md) and follows its rules: made-up data only, no cloud fallback, and it never uploads or merges.

## How it is used

1. A person adds an approved job to the existing [task queue](../deploy/coding-server/README.md#offline-task-queue-srv-06), naming the files it may change and a committed test that fails now and will prove it worked.
2. The worker makes its own copy of the code on a new `offline/…` branch, from the exact approved commit.
3. The local model edits only the named files, and the worker runs the tests.
4. If they fail, the model gets the error and up to two more tries. Then the worker stops, keeps nothing, and says the job needs Claude, Codex or a person.
5. If they pass, the worker commits locally and records the evidence for review.

It is for small, clear changes. Features that span many files, and anything on the off-limits list, are not for it.

## Rules

- **No network.** The system switches it off for the model and the worker. They talk through a socket file.
- **No access** to credentials, GitHub, Docker, administrator rights or district data.
- **Off limits:** database, sign-in, permission, health, safety, payment and workflow files, and existing tests.
- **One job at a time**, with memory and time limits, and one command to stop it.
- **What the model writes is untrusted.** Its code runs only inside the worker's sandbox, and passing tests is not approval: review and CI still decide.

## Approaches considered

| Option | Trade-off |
|---|---|
| **Small worker on the existing queue and test runner (chosen)** | Least code and tightest control; small jobs only |
| Ready-made agent such as OpenHands or Aider | More features, but more to install and secure, and heavy for a small model |
| Wait for more memory or a graphics card | Stronger models, but nothing now, and it costs money |

## Choosing the model

Measured on 27 December 2026 on a 4-processor cloud machine with the instructions the Dell lacks (AVX2, FMA, F16C, BMI2) left out of the runtime. Eight small jobs on real EduOS files, one file each: four repairs of a line broken on purpose and four small additions. Each had two tries and was graded by a hidden check plus the file's own unit tests.

| Model (licence) | Passed | Peak memory |
|---|---|---|
| **Qwen3.5-4B, 4-bit (Apache-2.0)** | **7 of 8, twice** | 4.4 GB; 3.3 GB with the settings used here |
| MiniCPM5-2B, 4-bit (Apache-2.0) | 5 of 8 | 2.4 GB |
| Qwen3.5-2B, 8-bit | 3 of 8 | 2.9 GB |
| Qwen2.5-Coder-1.5B, 4-bit (Apache-2.0) | 0 of 8; it never called the edit tool | 1.6 GB |

Eight jobs is a guide, not proof. The one failure (`Priority=HIGH` where `Priority=High` was asked for) was caught by the check, which is why untested output is never kept. One of those jobs then went through the whole worker with no network: adding a "lowest" quiz policy to `src/gradebook.js`. It was right on the first try, with one added line and the full unit suite run, in 65 seconds.

Of the 3.3 GB, 2.6 GB is the model file, which Linux can drop from memory and read again.

[Synthetic edit fixtures](../deploy/coding-server/model-benchmark-fixtures.json) are for future llama.cpp comparisons.
They are separate from the eight jobs above and provide no Dell or speed measurements.

## Build order

1. **SRV-03, the model.** `offline-model.sh` prepares a pinned payload on a connected machine and installs it without one; `edos-model.service` runs it with no network; `offline-model-check.py` proves it can edit and reports its speed. Remaining: the check's result on the Dell, before the model counts as the default.
2. **SRV-04, the worker.** `offline-worker.py` has two halves. `work` runs as `edos-agent.service`, an unprivileged user with no network, on a copy of the approved commit. `run` belongs to the person: it checks the job first, and afterwards accepts only one commit on the approved base that changes only the named files. Remaining: a job on the Dell, and restart recovery (Batch I36).
