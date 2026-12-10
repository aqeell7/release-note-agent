// Hand test for runPlanExecute: fake planner, executor and re-planner. No API.
import { runPlanExecute, type Executor, type Planner, type Replanner } from "../src/agent/plan-execute.js";

const planOf = (...steps: string[]): Planner => async () => steps;

// Fake executor: any step whose name contains "BROKEN" fails, the rest succeed.
const fakeExecutor: Executor = async (_task, step) =>
  step.includes("BROKEN") ? { ok: false, result: `could not do "${step}"` } : { ok: true, result: `did "${step}"` };

// Fake re-planner: swaps the broken step for a fixed one, keeps the rest.
const fixingReplanner: Replanner = async (_task, _done, failed, remaining) => [
  failed.step.replace("BROKEN", "FIXED"),
  ...remaining,
];

const neverCalled: Replanner = async () => {
  throw new Error("re-planner should not be called");
};

async function main() {
  console.log("=== T1 every step works");
  const r1 = await runPlanExecute({
    task: "t", planner: planOf("A", "B", "C"), executor: fakeExecutor, replanner: neverCalled, maxSteps: 10, maxReplans: 2,
  });
  console.log("result:", JSON.stringify({ answer: r1.answer, steps: r1.done.length, replans: r1.replans }));

  console.log("=== T2 one step fails, re-planner recovers");
  const r2 = await runPlanExecute({
    task: "t", planner: planOf("A", "B BROKEN", "C"), executor: fakeExecutor, replanner: fixingReplanner, maxSteps: 10, maxReplans: 2,
  });
  console.log("result:", JSON.stringify({ answer: r2.answer, replans: r2.replans, firstPlan: r2.plan }));
  console.log("done:", r2.done.map((d) => `${d.ok ? "ok" : "FAIL"}:${d.step}`).join(" | "));

  console.log("=== T3 keeps failing → gives up (must not hang)");
  const alwaysBroken: Replanner = async () => ["X BROKEN"];
  try {
    await runPlanExecute({
      task: "t", planner: planOf("A BROKEN"), executor: fakeExecutor, replanner: alwaysBroken, maxSteps: 10, maxReplans: 1,
    });
    console.log("❌ returned normally");
  } catch (err) {
    console.log("caught:", (err as Error).message);
  }

  console.log("=== T4 empty plan");
  const r4 = await runPlanExecute({
    task: "t", planner: planOf(), executor: fakeExecutor, replanner: neverCalled, maxSteps: 10, maxReplans: 2,
  });
  console.log("result:", JSON.stringify({ answer: r4.answer, steps: r4.done.length }));

  console.log("=== T5 plan longer than maxSteps");
  try {
    await runPlanExecute({
      task: "t", planner: planOf("A", "B", "C", "D"), executor: fakeExecutor, replanner: neverCalled, maxSteps: 2, maxReplans: 2,
    });
    console.log("❌ returned normally");
  } catch (err) {
    console.log("caught:", (err as Error).message);
  }
}

main();