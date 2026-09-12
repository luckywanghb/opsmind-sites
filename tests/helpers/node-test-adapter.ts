import { test as vitestTest, vi } from 'vitest';

/**
 * Node:test → vitest adapter.
 *
 * The OpsMind suite predates vitest and every case uses the default export
 * of `node:test` as `test(name, fn)` with an optional `t.mock.timers` clock.
 * `npx vitest run` is the required verification command, so this module maps
 * that small API surface onto vitest primitives:
 *
 * - `test(name, fn)` registers a vitest case and hands the callback a
 *   node:test-style context.
 * - `t.mock.timers.enable({ apis, now })` maps to fake timers limited to the
 *   requested clock APIs (`vi.useFakeTimers({ toFake, now })`).
 * - `t.mock.timers.tick(ms)` maps to `vi.advanceTimersByTime(ms)`.
 * - `t.mock.timers.reset()` maps to `vi.useRealTimers()`.
 *
 * Assertions stay on `node:assert/strict`, which behaves identically under
 * both runners. Anything outside this surface must fail loudly here instead
 * of silently misbehaving.
 */

export interface NodeMockTimers {
  enable(options?: { apis?: readonly string[]; now?: number }): void;
  tick(milliseconds: number): void;
  reset(): void;
}

export interface NodeTestContext {
  readonly name: string;
  readonly mock: { readonly timers: NodeMockTimers };
}

type NodeTestFunction = (t: NodeTestContext) => void | Promise<void>;

function createContext(name: string): NodeTestContext {
  return {
    name,
    mock: {
      timers: {
        enable(options: { apis?: readonly string[]; now?: number } = {}) {
          // node:test fakes the matching clear* API together with each set*
          // API; vitest must see both or clearTimeout/clearInterval become
          // no-ops against fake timer handles.
          const counterpart: Record<string, string> = {
            setTimeout: 'clearTimeout',
            setInterval: 'clearInterval',
            setImmediate: 'clearImmediate',
          };
          const apis = options.apis === undefined
            ? undefined
            : [
                ...options.apis,
                ...options.apis
                  .map((api) => counterpart[api])
                  .filter((api): api is string => Boolean(api)),
              ];
          vi.useFakeTimers({
            ...(options.now === undefined ? {} : { now: options.now }),
            ...(apis === undefined
              ? {}
              : {
                  toFake: apis as (
                    | 'setTimeout'
                    | 'clearTimeout'
                    | 'setInterval'
                    | 'clearInterval'
                    | 'setImmediate'
                    | 'clearImmediate'
                    | 'Date'
                    | 'performance'
                  )[],
                }),
          });
        },
        tick(milliseconds: number) {
          vi.advanceTimersByTime(milliseconds);
        },
        reset() {
          vi.useRealTimers();
        },
      },
    },
  };
}

type NodeTestOptions = { skip?: boolean | string; todo?: boolean | string };

function register(name: string, fn: NodeTestFunction): unknown;
function register(name: string, options: NodeTestOptions, fn: NodeTestFunction): unknown;
function register(
  name: string,
  optionsOrFn: NodeTestOptions | NodeTestFunction,
  maybeFn?: NodeTestFunction,
): unknown {
  const options: NodeTestOptions =
    typeof optionsOrFn === 'function' ? {} : optionsOrFn;
  const fn: NodeTestFunction =
    typeof optionsOrFn === 'function' ? optionsOrFn : (maybeFn as NodeTestFunction);
  const runner = options.skip
    ? vitestTest.skip
    : options.todo
      ? vitestTest.todo
      : vitestTest;
  return runner(name, async () => {
    try {
      await fn(createContext(name));
    } finally {
      // node:test resets mock timers automatically after every test; the
      // suite relies on that cleanup (several cases enable timers without an
      // explicit reset). Mirror it so leaked fake clocks cannot leak into
      // the next case.
      vi.useRealTimers();
    }
  });
}

export default register;

/** Named-export interop for `import { test } from 'node:test'`-style use. */
export { register as test };
