import type { FaultScenario } from "../types.js";

export const truncatedToolJsonScenario: FaultScenario = {
  id: "truncated-tool-json",
  name: "Truncated Tool-Call JSON Arguments",
  aliases: ["bad-tool-json", "tool-truncation"],
  description:
    "Streams a tool_use / function_call delta whose JSON arguments cut off mid-object, testing agent recovery.",
  execute(ctx) {
    const toolName = ctx.config.toolName ?? "read_file";
    const plan = ctx.provider.buildTruncatedToolStream(ctx.model, toolName);
    return {
      type: "stream",
      plan,
      summary: `Truncated JSON arguments for tool "${toolName}"`,
    };
  },
};
