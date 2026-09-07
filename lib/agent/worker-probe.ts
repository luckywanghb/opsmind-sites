import { END, START, StateGraph, StateSchema } from '@langchain/langgraph';
import { z } from 'zod';

/**
 * Keep this probe deliberately small: it exercises the graph API that the
 * migration needs without introducing a model, tools, persistence, or a
 * framework route.
 */
const WORKER_PROBE_MAX_STEPS = 3;

const WorkerProbeState = new StateSchema({
  input: z.string(),
  steps: z.number().default(0),
  trace: z.array(z.string()).default(() => []),
});

const workerProbeGraph = new StateGraph(WorkerProbeState)
  .addNode('work', (state) => ({
    steps: state.steps + 1,
    trace: [...state.trace, `work:${state.steps + 1}`],
  }))
  .addNode('review', (state) => ({
    trace: [...state.trace, `review:${state.steps}`],
  }))
  .addEdge(START, 'work')
  .addEdge('work', 'review')
  .addConditionalEdges('review', (state) =>
    state.steps >= WORKER_PROBE_MAX_STEPS ? END : 'work',
  )
  .compile();

type WorkerProbeResult = {
  input: string;
  steps: number;
  trace: string[];
};

async function runWorkerProbe(
  input = 'worker-probe',
): Promise<WorkerProbeResult> {
  const result = await workerProbeGraph.invoke({ input });
  return {
    input: result.input,
    steps: result.steps,
    trace: result.trace,
  };
}

/**
 * A standalone Worker entrypoint lets Wrangler/Miniflare exercise the same
 * module in the Workers runtime without adding an application route.
 */
const workerProbeWorker = {
  async fetch(): Promise<Response> {
    try {
      const result = await runWorkerProbe();
      return new Response(JSON.stringify(result), {
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return new Response(JSON.stringify({ error: message }), {
        status: 500,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
    }
  },
};

export default workerProbeWorker;
