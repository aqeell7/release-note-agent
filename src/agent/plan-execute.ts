// Plan-and-Execute: a planner writes the to-do list, an executor does one item
// at a time, and a re-planner rewrites the rest of the list when an item fails.
// S6: it can also START FROM SAVED PROGRESS and REPORT progress after every step.

// What one finished step looks like in our record.
export type StepRecord = {
  step: string;    // the plan item, e.g. "Read every file in inbox"
  ok: boolean;     // did the executor manage it?
  result: string;  // what it found / did (or why it failed)
};

// The three "brains" this pattern needs (passed in, so the drill can fake them).
export type Planner = (task: string) => Promise<string[]>;
export type Executor = (task: string, step: string, done: StepRecord[]) => Promise<{ ok: boolean; result: string }>;
export type Replanner = (task: string, done: StepRecord[], failed: StepRecord, remaining: string[]) => Promise<string[]>;

// S6: everything needed to continue a run later. This is what gets saved to disk.
export type Progress = {
  plan: string[];       // the first plan
  remaining: string[];  // steps not run yet
  done: StepRecord[];   // steps already run
  replans: number;
};

export type RunPlanExecuteOptions = {
  task: string;
  planner: Planner;
  executor: Executor;
  replanner: Replanner;
  maxSteps: number;   // safety cap on executed steps
  maxReplans: number; // safety cap on re-plans
  start?: Progress;   // S6: saved progress to continue from (skips the planner)
  onProgress?: (p: Progress) => Promise<void>; // S6: called after the plan is made and after every step
};

export type PlanExecuteResult = {
  answer: string;       // the last step's result
  plan: string[];       // the FIRST plan, kept to compare with what really happened
  done: StepRecord[];   // every executed step, in order, failures included
  replans: number;
};

const list = (steps: string[]) => steps.map((s, i) => `  ${i + 1}) ${s}`).join("\n");

export async function runPlanExecute({
  task,
  planner,
  executor,
  replanner,
  maxSteps,
  maxReplans,
  start,
  onProgress,
}: RunPlanExecuteOptions): Promise<PlanExecuteResult> {
  let plan: string[];
  let remaining: string[];
  let done: StepRecord[];
  let replans: number;

  if (start) {
    // Resume: take everything from the saved progress. No planner call.
    plan = start.plan;
    remaining = [...start.remaining];
    done = [...start.done];
    replans = start.replans;
    console.log(`RESUMING: ${done.length} step(s) already done, ${remaining.length} left:\n${list(remaining)}`);
  } else {
    plan = await planner(task);
    remaining = [...plan];
    done = [];
    replans = 0;
    console.log(`PLAN:\n${list(plan)}`);
  }

  const report = () => (onProgress ? onProgress({ plan, remaining: [...remaining], done: [...done], replans }) : Promise.resolve());
  await report(); // save the plan before doing any work

  while (remaining.length > 0) {
    if (done.length >= maxSteps) {
      throw new Error(`Plan-execute hit maxSteps (${maxSteps}) without finishing`);
    }

    const step = remaining.shift()!;

    const outcome = await executor(task, step, done);

    const record: StepRecord = { step, ok: outcome.ok, result: outcome.result };
    done.push(record);
    console.log(`${record.ok ? "✔" : "✘"} ${step}\n    → ${record.result.slice(0, 160)}`);

    if (record.ok) {
      await report(); // save after every finished step
      continue;
    }

    if (replans >= maxReplans) {
      throw new Error(`Gave up: a step failed after ${maxReplans} re-plan(s)`);
    }

    remaining = await replanner(task, done, record, remaining);
    replans++;
    console.log(`RE-PLAN #${replans}:\n${list(remaining)}`);
    await report(); // save the new plan too
  }

  const last = done[done.length - 1];
  return { answer: last ? last.result : "", plan, done, replans };
}