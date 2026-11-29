import type {
  ChatCompletionMessage,
  ChatCompletionMessageParam,
} from "openai/resources/chat/completions";

// The model's "brain": give it the conversation, get back its next move.
export type CallModel = (
  messages: ChatCompletionMessageParam[]
) => Promise<ChatCompletionMessage>;

// The "hands": run one tool by name with the model's raw JSON args.
// Must NEVER throw: problems come back as an error string.
export type RunTool = (name: string, rawArgs: string) => Promise<string>;

export type RunAgentOptions = {
  messages: ChatCompletionMessageParam[];
  callModel: CallModel;
  runTool: RunTool;
  maxTurns: number;
};

export type AgentResult = {
  answer: string;
  turns: number;
  toolCalls: number;
};

function preview(text: string): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > 70 ? oneLine.slice(0, 70) + "..." : oneLine;
}

export async function runAgent({
  messages,
  callModel,
  runTool,
  maxTurns,
}: RunAgentOptions): Promise<AgentResult> {
  let toolCalls = 0;

  for (let turn = 1; turn <= maxTurns; turn++) {
    // YOU (1): ask the brain for its next move: send it the whole conversation, keep the answer as `reply`.
    const reply = await callModel(messages);

    // YOU (2): natural exit: if the reply asks for no tools (tool_calls missing OR an empty list),
    //          the agent is done -> return an AgentResult (its text, which turn this is, the tool count).
    if (!reply.tool_calls || reply.tool_calls.length === 0) {
      return {
        answer: reply.content ?? "",
        turns: turn,
        toolCalls,
      };
    }

    // YOU (3): add the model's own reply (the "order slip") to the conversation, BEFORE any results.
    messages.push(reply as ChatCompletionMessageParam);

    for (const call of reply.tool_calls) {
      if (call.type !== "function") continue; // skips "custom" tool calls + lets TS see call.function

      // YOU (4): run the tool the model picked, with the args it wrote; keep the text as `result`.
      const result = await runTool(call.function.name, call.function.arguments);

      console.log(
        `  turn ${turn}: ${call.function.name}(${call.function.arguments}) -> ${preview(result)}`
      );

      // YOU (5): add ONE tool message to the conversation: the result, tagged with this call's id.
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        content: result,
      });

      toolCalls++;
    }
  }

  // YOU (6): cap exit: we only get here if the model never stopped asking for tools.
  //          This is a failure, not a success -> throw an Error with exactly this text:
  //          Agent hit maxTurns (<maxTurns>) without finishing
  throw new Error(`Agent hit maxTurns (${maxTurns}) without finishing`);
}