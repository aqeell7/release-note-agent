// Plan-and-Execute: a planner writes the to-do list, an executor does one item
// at a time, and a re-planner rewrites the rest of the list when an item fails.

// What one finished step looks like in our record.
export type StepRecord = {
  step: string;    // the plan item, e.g. "Read every file in inbox"
  ok: boolean;     // did the executor manage it?
  result: string;  // what it found / did (or why it failed)
};

// The three "brains" this pattern needs (passed in, so the drill can fake them).
export type Planner = (task: string) => Promise<string[]>;
export type Executor = (
  task: string,
  step: string,
  done: StepRecord[]
) => Promise<{ ok: boolean; result: string }>;
export type Replanner = (
  task: string,
  done: StepRecord[],
  failed: StepRecord,
  remaining: string[]
) => Promise<string[]>;

export type RunPlanExecuteOptions = {
  task: string;
  planner: Planner;
  executor: Executor;
  replanner: Replanner;
  maxSteps: number;   // safety cap on executed steps
  maxReplans: number; // safety cap on re-plans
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
}: RunPlanExecuteOptions): Promise<PlanExecuteResult> {
  // YOU (1): ask the planner for the to-do list for this task; keep it as `plan`.
  const plan = await planner(task);
  console.log(`PLAN:\n${list(plan)}`);

  let remaining = [...plan]; // a copy we can shrink and replace; `plan` stays as the original
  const done: StepRecord[] = [];
  let replans = 0;

  while (remaining.length > 0) {
    // YOU (2): safety cap: if we've already run maxSteps steps, throw an Error with exactly this text:
    //          Plan-execute hit maxSteps (<maxSteps>) without finishing
    if (done.length >= maxSteps) {
      throw new Error(`Plan-execute hit maxSteps (${maxSteps}) without finishing`);
    }

    // YOU (3): take the NEXT step off the FRONT of `remaining`; keep it as `step`.
    const step = remaining.shift()!;

    // YOU (4): ask the executor to do that step (give it the task, the step, and what's done so far); keep it as `outcome`.
    const outcome = await executor(task, step, done);

    // YOU (5): build a StepRecord `record` from the step + outcome, and add it to `done`.
    const record: StepRecord = {
      step,
      ok: outcome.ok,
      result: outcome.result,
    };
    done.push(record);

    console.log(`${record.ok ? "✔" : "✘"} ${step}\n    → ${record.result.slice(0, 160)}`);

    // YOU (6): if the step worked, go straight to the next loop round.
    if (record.ok) continue;

    // YOU (7): it failed. If we've already used up maxReplans, throw an Error with exactly this text:
    //          Gave up: a step failed after <maxReplans> re-plan(s)
    if (replans >= maxReplans) {
      throw new Error(`Gave up: a step failed after ${maxReplans} re-plan(s)`);
    }

    // YOU (8): ask the re-planner for NEW remaining steps (task, done, the failed record, remaining);
    //          replace `remaining` with them, and count one more re-plan.
    remaining = await replanner(task, done, record, remaining);
    replans++;

    console.log(`RE-PLAN #${replans}:\n${list(remaining)}`);
  }

  const last = done[done.length - 1];
  return { answer: last ? last.result : "", plan, done, replans };
}