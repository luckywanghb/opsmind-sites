# MVP1 parity contract tests

The deterministic tests in `tests/parity/` exercise the current TypeScript tool and grounding exports without a model provider, Worker runtime, or D1 database. They keep the accepted Python fixture values observable while avoiding assertions for capabilities that are not registered in the Sites port.

Run the parity suite from the `opsmind-sites` directory:

```sh
node --import tsx --test tests/parity/tools-contract.test.ts tests/parity/grounding-contract.test.ts
```

The supporting checks are:

```sh
npx tsc --noEmit
npx oxlint tests/parity/tools-contract.test.ts tests/parity/grounding-contract.test.ts
npx oxfmt --check tests/parity/tools-contract.test.ts tests/parity/grounding-contract.test.ts
```

`evals/golden-v0.3.json` is copied byte-for-byte from accepted commit `65abbe51df908e4166c100776170e5cc26ba4e73` in `opsmind-p1-012`. Verify the copy with:

```sh
cmp -s evals/golden-v0.3.json \
  <(git -C /Users/hongbo/vscode/agent/opsmind-p1-012 \
      show 65abbe51df908e4166c100776170e5cc26ba4e73:evals/golden-v0.3.json)
```

The tool contract cases cover the four registered read-only capabilities, their accepted synthetic found values, typed `not_found` values, lexical matching for K001 through K004, compact knowledge projections, and rejection of unknown fields or provenance on a not-found response. The grounding cases cover deterministic duplicate evidence ID repair, stale or unknown references, undeclared fields such as `source_file`, duplicate references, typed payload tampering, status-copy mismatches, typed NOT_FOUND rendering, and rendering only declared source facts.

The suite does not claim a real provider invocation, Worker bundle execution, D1 persistence behavior, UI behavior, authentication, or deployment. Those checks remain release-gate work for the independent tester. The accepted C09 log-search scenario also remains a documented capability gap because the MVP1 registry intentionally contains the four tools above.

Development verification on 2026-09-07:

- parity tests: 13 passed, exit 0;
- TypeScript check: exit 0;
- oxlint: exit 0;
- oxfmt check: exit 0;
- golden fixture comparison: exit 0, 14,386 bytes.
