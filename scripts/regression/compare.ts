/**
 * Compare CLI (MVP1.2b M12B-02).
 *
 * Usage (from the repo root):
 *   node --import tsx scripts/regression/compare.ts \
 *     --a docs/regression/run-a --b docs/regression/run-b \
 *     --out docs/regression/compare-ab
 *
 * Reads the two run directories' result.jsonl (never re-runs), refuses to
 * compare when suite_id / suite_version / mode differ, and writes
 * compare.json + compare.md into --out. Exit codes: 0 = compare completed
 * (regressions are data, not process failures); 2 = argument/input error.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  compareRuns,
  loadRunDirectory,
  renderCompareJson,
  renderCompareMarkdown,
} from '../../lib/eval/compare';

interface CliArgs {
  a: string;
  b: string;
  out: string;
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
  if (!args.a) throw new Error('--a <dir> is required');
  if (!args.b) throw new Error('--b <dir> is required');
  return {
    a: args.a,
    b: args.b,
    out: args.out ?? path.join('docs', 'regression', 'compare-latest'),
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

  let report;
  try {
    const [runA, runB] = await Promise.all([loadRunDirectory(args.a), loadRunDirectory(args.b)]);
    report = compareRuns(runA, runB);
  } catch (error) {
    console.error(`input error: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }

  await mkdir(args.out, { recursive: true });
  const jsonPath = path.join(args.out, 'compare.json');
  const markdownPath = path.join(args.out, 'compare.md');
  await writeFile(jsonPath, renderCompareJson(report));
  await writeFile(markdownPath, renderCompareMarkdown(report));

  const { counts } = report;
  console.log(
    `suite=${report.suiteId} v${report.suiteVersion} mode=${report.mode} ` +
      `改善=${counts.improved} 退化=${counts.regressed} 持续通过=${counts.still_passing} 持续失败=${counts.still_failing}`,
  );
  console.log(`wrote ${jsonPath}`);
  console.log(`wrote ${markdownPath}`);
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(`compare failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  });
