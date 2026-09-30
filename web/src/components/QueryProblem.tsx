import { ApiError } from "@/lib/api";
import { Problem } from "./Status";

interface Props {
  error: unknown;
  /** What to say when the data simply has not been prepared yet (a 404 from the engine). */
  missing: { title: string; hint: string };
}

/**
 * One place that turns a failed request into the right message: a missing artifact says how to
 * create it, a refused comparison says why, and a dead engine says how to start it.
 */
export function QueryProblem({ error, missing }: Props) {
  if (error instanceof ApiError && error.status === 404) return <Problem title={missing.title}>{missing.hint}</Problem>;
  if (error instanceof ApiError && error.status === 422) return <Problem title="That request was not valid">{error.message}</Problem>;
  return (
    <Problem title="Can't reach the engine">
      The analysis engine is not answering. Start everything with "npm run dev" (or "npm start" for the built app) in the project folder, then reload.
    </Problem>
  );
}
