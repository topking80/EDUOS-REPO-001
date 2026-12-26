# INF-07 — Private EDEN multi-node inference feasibility

Status: proposed extension of the existing INF-07 hardware-validation slice, not implementation or a release commitment. No change to build queue rank, provider permissions or school-agent authority.

## Decision

The [AgileSingh caption](https://www.tiktok.com/@agilesingh/video/7710279130398592263) describes NVIDIA Personal AI Router (PAIR). The [official getting-started guide](https://docs.nvidia.com/local-ai/nvpair/getting-started) and [architecture](https://docs.nvidia.com/local-ai/nvpair/architecture) describe routing independent requests to compatible paired machines with a running engine and resident model. They do not combine GPU/RAM capacities or shard a single request. The [upstream project](https://github.com/NVIDIA/Personal-AI-Router) and [technical overview](https://developer.nvidia.com/blog/nvidia-pair-virtual-inference-router-expands-available-compute-on-your-local-network/) are evaluation references, not approved dependencies. Full video playback, package/license clearance, actual host/GPU/OS fit, throughput and cost have not been verified.

Keep Master Control and EDEN's coordination services on an independently provisioned private host. The owner's older Dell is a candidate, not a confirmed host. Use compatible separately approved spare computers as inference workers if a single-node benchmark identifies a bottleneck. Do not put the district database, student data, signing keys, production credentials, or agent tools on those workers. Each model-serving machine needs enough memory for its own model and runtime. No hardware, subscription or cloud-service purchase proposed.

## Existing boundaries

- [INF-07 and execution backlog](MASTER-ROADMAP-PR-BACKLOG.md) already include Dell feasibility, Qwen small-model candidates, fixed resource bounds and hardware-owner validation; preserve those work items.
- [Private staging](PRIVATE-STAGING.md) governs synthetic-only deployment, private identity, isolation, network and recovery checks. Review hardware and exact candidate package, license and model digests before any installation, model download or node pairing.
- [AI providers](../src/ai/providers.js) currently use a deterministic local template default; the OpenAI-compatible provider requires explicit external-provider enablement and returns a flagged local-template fallback on failure. It is not a local LLM adapter.
- [Provider egress](../src/ai/provider-egress.js) and [webhook destination validation](../src/webhooks.js) restrict destinations and DNS, reject redirects and bound requests. PAIR's loopback-compatible proxy or a private LAN node is not automatically a valid production destination. Do not enable insecure-loopback development settings in staging/production, weaken public-address/hostname checks, broaden an existing allowlist or add a generic private-network bypass. A future separately reviewed local inference adapter must use a server-owned pinned endpoint and authenticated, restricted transport with no arbitrary destination, no direct agent network access and no external fallback. Preserve existing template behavior in this roadmap-only change.
- [Agent supervision](ENG-06-AGENT-SUPERVISION.md) and [evaluation](ENG-06-AGENT-EVALUATION.md) remain controlling: roles, tenant/school isolation, budgets, approval, verified outcomes, cancellation, audit, safe blocked state. [Castle](../../skills/eduos-castle-defense/SKILL.md) independently reviews the proposed node and package trust boundaries. Model output cannot authorize actions.

## Dependency-ordered evaluation within INF-07

1. Inventory owner-approved host and candidate workers: OS/arch, CPU, RAM, GPU/VRAM, disk, network trust, power availability and exact supported engine/package versions. No device enrollment or hardware assumptions.
2. Baseline a single approved model in a private disposable environment. Use a small synthetic Leo lesson draft or public-resource summary plus a known-answer comprehension fixture, with deterministic configuration, fixed model/version/hash, prompt set and maximum context/output. Compare the existing template result. Record cold/warm latency, TTFT, tokens/s, peak memory, liveness and output rubric; do not claim quality from throughput alone.
3. Only if independently justified, evaluate one pinned PAIR package and two consenting compatible workers on a dedicated test network. Keep API endpoints inaccessible outside the authorized service/host; deny unknown peers and public egress, confirm peer identity, approved local model sources and no external workload forwarding. Benchmark identical model copies on each eligible node with fixed seed/settings where supported; compare 1/2/4 concurrent synthetic requests, at least 20 repetitions per condition after warmup, plus recorded cold starts. Vary node count, not workload/model. Record request counts, actual placement, p50/p95 completion and TTFT, aggregate throughput, malformed/timeout rate, peak RAM/VRAM/CPU and wall power if meter available. Mark missing measurements unavailable.
4. Rehearse failure: unavailable node, missing model, overloaded/OOM, timeout, duplicate/late result, process restart, cancellation and disconnection. Enforce bounded admission, explicit unavailable/template-only outcome, no unsafe provider fallback, no duplicate agent side effects. Validate isolation with two fictional districts, using only their own scoped synthetic data and independent verifier. Inference has no write authority.
5. Compare matched baseline/candidate evidence under ENG-06 and an operator-specified latency/resource/quality threshold fixed before benchmarking. Reject a candidate that fails any safety invariant; retain the single-node/manual or local-template option unless concurrency benefit is measured and operator approves. Report energy cost using measured watt-hours and owner-provided tariff, not free-compute claims. Separate approval required for any runtime adapter or school pilot.

## Proposed acceptance cases (not executed)

| ID | Required evidence |
|---|---|
| PAIR-01 | Hardware compatibility and pinned package/model/license evidence; each worker fits its own model, no pooling assumed. |
| PAIR-02 | Exact benchmark fixture, model/hash/settings and matched single-vs-two-node results; observed placement and output-quality rubric. |
| PAIR-03 | Unknown/unpaired peer, foreign tenant and stale/expired request denied without data disclosure. |
| PAIR-04 | Network boundary and zero unauthorized egress demonstrated; no insecure loopback or broad allowlist relaxation. |
| PAIR-05 | Missing model, bounded queue, OOM/timeout and node loss give explicit outcomes; no silent external fallback. |
| PAIR-06 | Stop/restart/late-result handling prevents duplicate actions; inference cannot perform writes or approve work. |
| PAIR-07 | Independent ENG-06 safety and quality comparison, documented failed/unknown/unrun cases and operator decision; no production activation. |
| PAIR-08 | Resource/energy measurements and rollback to single-node/template baseline; report unmeasured costs as unknown. |

Scope of this PR is documentation only. The proposed cases require an approved host, separately approved packages and exact-head verification; none are presented as passed.
