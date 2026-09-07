# LangGraph Worker probe result

Date: 2026-09-07

## Scope

This probe checks the smallest graph shape required by ADR-008 in the current
Sites/Vinext and Cloudflare Worker toolchain:

- `StateGraph` state schema and two nodes (`work`, `review`)
- `START`/normal edges and one conditional edge
- an explicit three-step loop budget
- graph invocation from a standalone Worker `fetch` handler

The probe does not add an application route and does not exercise a model,
provider transport, tools, D1, persistence, checkpointers, or the grounding
renderer. A successful probe therefore establishes graph execution only.

## Selected versions

The package metadata was read from the npm registry on 2026-09-07. The stable
`latest` tag was selected without a broad dependency upgrade:

| Package | Locked version | Relevant metadata |
| --- | --- | --- |
| `@langchain/langgraph` | `1.4.14` | npm `latest`; Node `>=18`; peer `@langchain/core ^1.1.48`, `zod ^3.25.32 \|\| ^4.2.0` |
| `@langchain/core` | `1.2.9` | Node `>=20`; required LangGraph peer |
| `zod` | `4.5.4` | LangGraph peer; current 4.x release accepted by the peer range |
| `@langchain/langgraph-checkpoint` | `1.1.5` | Installed transitively by LangGraph |
| `@langchain/langgraph-sdk` | `1.10.2` | Installed transitively by LangGraph |

The direct dependencies were installed with:

```text
npm install --save-exact @langchain/langgraph@1.4.14 @langchain/core@1.2.9 zod@3.25.76
```

That first install exposed a type incompatibility between LangGraph 1.4.14's
`StateSchema` standard-schema contract and Zod 3.25.76 (`jsonSchema` is absent
from the Zod 3 type). The probe did not compile with Zod 3. The package peer
range permits Zod 4, so the direct dependency was changed with:

```text
npm install --save-exact zod@4.5.4
```

The probe then compiled. The install command exited 0; npm reported 14 audit
vulnerabilities in the full dependency tree. No audit fix or broad upgrade was
run.

The graph API and installation shape follow the official
[LangGraph Graph API](https://docs.langchain.com/oss/javascript/langgraph/graph-api),
[LangGraph usage guide](https://docs.langchain.com/oss/javascript/langgraph/use-graph-api),
and [LangGraph npm package](https://www.npmjs.com/package/@langchain/langgraph).

## Implementation

[`lib/agent/worker-probe.ts`](../lib/agent/worker-probe.ts) is an isolated
Worker entrypoint. `work` increments `steps` and appends a trace item;
`review` appends a trace item and routes to `END` once `steps >= 3`, otherwise
back to `work`. The module has only a default Worker export. This matters for
Wrangler: an earlier version also exported the budget constant and the Worker
runtime rejected it as an invalid handler with:

```text
Incorrect type for map entry 'WORKER_PROBE_MAX_STEPS': the provided value is not of type 'function or ExportedHandler'.
```

The constant, graph function, and type are now module-local so Wrangler sees a
valid default-only Worker entry.

The LangGraph package root imports `node:async_hooks` to initialize its
AsyncLocalStorage integration. The existing `vite.config.ts` Worker config
already has `compatibility_flags: ['nodejs_compat']`; no application config
change was needed. Cloudflare documents the supported subset in
[Node.js compatibility](https://developers.cloudflare.com/workers/runtime-apis/nodejs/)
and [AsyncLocalStorage](https://developers.cloudflare.com/workers/runtime-apis/nodejs/asynclocalstorage/).

## Verification

The following checks ran against the current working tree:

| Check | Exit | Result |
| --- | ---: | --- |
| `npx tsc --noEmit --pretty false --target ES2022 --module ESNext --moduleResolution bundler --strict --skipLibCheck lib/agent/worker-probe.ts` | 0 | Probe type-checks |
| `npx oxlint lib/agent/worker-probe.ts` | 0 | No lint findings |
| `npx oxfmt --check lib/agent/worker-probe.ts` | 0 | Formatting clean |
| `WRANGLER_LOG_PATH=.wrangler/logs MINIFLARE_REGISTRY_PATH=.wrangler/registry npx wrangler deploy lib/agent/worker-probe.ts --dry-run --name opsmind-langgraph-probe --compatibility-date=2026-05-22 --compatibility-flags=nodejs_compat` | 0 | Worker bundle produced; 2,610.78 KiB upload, 491.79 KiB gzip, no bindings |
| `npm run build` (`vinext build`) | 0 | Existing Sites app build completed through all five Vinext environments |

The final Worker-runtime invocation used Wrangler `4.92.0` and the latest
compatibility date supported by that installed local runtime (`2026-05-22`):

```text
WRANGLER_LOG_PATH=.wrangler/logs MINIFLARE_REGISTRY_PATH=.wrangler/registry WRANGLER_SEND_METRICS=false npx wrangler dev lib/agent/worker-probe.ts --local --ip 127.0.0.1 --port 8787 --inspector-port 0 --compatibility-date=2026-05-22 --compatibility-flags=nodejs_compat --show-interactive-dev-session=false --log-level=error
curl -fsS -D - http://127.0.0.1:8787/
```

The `curl` exited 0 and returned HTTP 200 with:

```json
{"input":"worker-probe","steps":3,"trace":["work:1","review:1","work:2","review:2","work:3","review:3"]}
```

This is a real local Wrangler/Miniflare Worker invocation of the probe module,
not a Node-only call. The server was stopped after the request.

## Limits and follow-up

An initial attempt with `--compatibility-date=2026-09-07` could not start:
Wrangler 4.92.0 reported that its bundled server supports dates only through
`2026-05-22`. The passing invocation therefore proves compatibility with the
installed local Workers runtime at that date; it does not independently test a
newer Workers runtime. The project already enables `nodejs_compat`, which was
included in the passing invocation.

The Vinext app build passing does not mean the probe is part of an application
route: the probe remains intentionally unimported from the app. The separate
Wrangler dry-run and HTTP request are the evidence for Worker bundling and
execution. No claim is made here about model calls, D1, persistence, or the
full backend graph.

The first Vinext build attempt exited 1 while another workspace agent was
changing UI files and `app/layout.tsx` temporarily had no `app/globals.css`.
After that file was restored, the complete `npm run build` rerun exited 0.
The current full-project `npx tsc --noEmit --pretty false` is separately
blocked by parallel `lib/agent/tools.ts` return objects missing the required
`resultStatus` field; the isolated probe type-check above remains green and
the probe file was not changed to mask that unrelated error.
