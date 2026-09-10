/**
 * Regression CLI (MVP1.2a M12A-02).
 *
 * Usage (from the repo root, after `npm run build`):
 *   node --import tsx scripts/regression/run.ts \
 *     --suite evals/regression-v1.json \
 *     --mode selftest --script scripts/regression/fixtures/selftest-script.json \
 *     --out docs/regression/latest
 *
 *   DEEPSEEK_API_KEY=... node --import tsx scripts/regression/run.ts \
 *     --suite evals/regression-v1.json --mode live --out docs/regression/live
 *
 * Optional `--config <snapshot.json>` (MVP1.2b M12B-01) injects a published
 * configuration snapshot (e.g. saved from GET /api/v1/config/versions/{id}).
 * The file is validated with the shared canonicalSnapshot validator; invalid
 * files are rejected with an actionable setup error (exit code 2). Without
 * --config the runner keeps the builtin 1.2a behavior.
 *
 * Writes result.jsonl + report.md into --out. Exit codes: 0 = run completed
 * (case outcomes are data, not process failures); 2 = setup error (bad suite,
 * missing script, missing DEEPSEEK_API_KEY in live mode). Live mode never
 * falls back to the mock provider.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  parseRegressionSuite,
  runRegressionSuite,
  validateSelftestScript,
} from '../../lib/eval/runner';
import { renderJsonl, renderMarkdown } from '../../lib/eval/report';
import type { ConfigSnapshot } from '../../lib/config/contracts';
import { canonicalSnapshot } from '../../lib/server/config';
import type { SiteEnvironment } from '../../lib/server/runtime';

interface CliArgs {
  suite: string;
  mode: 'selftest' | 'live';
  script: string | null;
  out: string;
  config: string | null;
}

function parseArgs(argv: string[]): CliArgs {
  const args: Record<string, string> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) throw new Error(`unexpected argument: ${token}`);
    const key = token.slice(2);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`--${key} requires a value`);
    args[key] = value;
    index += 1;
  }
  if (!args.suite) throw new Error('--suite <path> is required');
  const mode = args.mode ?? 'selftest';
  if (mode !== 'selftest' && mode !== 'live') throw new Error('--mode must be selftest or live');
  return {
    suite: args.suite,
    mode,
    script: args.script ?? null,
    out: args.out ?? path.join('docs', 'regression', 'latest'),
    config: args.config ?? null,
  };
}

async function main(): Promise<number> {
  let args: CliArgs;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`setup error: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }

  let suite;
  try {
    suite = parseRegressionSuite(JSON.parse(await readFile(args.suite, 'utf8')));
  } catch (error) {
    console.error(`setup error: cannot load suite: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }

  let script;
  if (args.mode === 'selftest') {
    if (!args.script) {
      console.error('setup error: selftest mode requires --script <path> (scripted mock responses per case)');
      return 2;
    }
    try {
      script = validateSelftestScript(suite, JSON.parse(await readFile(args.script, 'utf8')));
    } catch (error) {
      console.error(`setup error: ${error instanceof Error ? error.message : String(error)}`);
      return 2;
    }
  }

  let configuration: ConfigSnapshot | undefined;
  if (args.config) {
    try {
      configuration = canonicalSnapshot(JSON.parse(await readFile(args.config, 'utf8')));
    } catch (error) {
      console.error(
        `setup error: invalid configuration snapshot at ${args.config}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return 2;
    }
  }

  const environment: SiteEnvironment = { ...process.env, OPSMIND_APP_VERSION: 'opsmind-regression-cli' };
  if (args.mode === 'live' && !(typeof environment.DEEPSEEK_API_KEY === 'string' && environment.DEEPSEEK_API_KEY.trim())) {
    console.error('setup error: live mode requires DEEPSEEK_API_KEY; refusing to fall back to mock (NO SILENT FALLBACK)');
    return 2;
  }

  const result = await runRegressionSuite({
    suite,
    mode: args.mode,
    script,
    environment,
    idPrefix: `eval-${args.mode}`,
    configuration,
  });

  await mkdir(args.out, { recursive: true });
  const jsonlPath = path.join(args.out, 'result.jsonl');
  const reportPath = path.join(args.out, 'report.md');
  await writeFile(jsonlPath, renderJsonl(result));
  await writeFile(reportPath, renderMarkdown(result));

  const passed = result.cases.filter((item) => item.passed).length;
  console.log(`mode=${result.mode} cases=${result.cases.length} passed=${passed} durationMs=${result.durationMs}`);
  console.log(`wrote ${jsonlPath}`);
  console.log(`wrote ${reportPath}`);
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(`runner failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  });
