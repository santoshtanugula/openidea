import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentConfigOption, AgentProvider } from "@/bindings";
import { answer, answeringAgent } from "./answer";
import { useAgents } from "./store";

const create = vi.hoisted(() => vi.fn());
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  commands: { agentCreate: create },
}));

const option = (category: string, ...values: string[]): AgentConfigOption => ({
  id: category,
  name: category,
  description: null,
  category,
  current: values[0]!,
  values: values.map((value) => ({ value, name: value, description: null })),
  via: "option",
});
const install = (...config: AgentConfigOption[]) =>
  useAgents.setState({
    providers: [{ id: "helper", name: "Helper", installed: true, config } as unknown as AgentProvider],
  });
const ask = () =>
  answer({ prompt: "Where does it start?", projectRoot: "/p", signal: new AbortController().signal, timeoutMs: 1000 });

describe("answer", () => {
  const before = useAgents.getState();
  beforeEach(() => create.mockResolvedValue({ status: "error", error: { kind: "other", message: "stop here" } }));
  afterEach(() => {
    create.mockReset();
    useAgents.setState(before, true);
  });

  it("asks a hidden task that may read the project but not change it", async () => {
    install(option("model", "smart"), option("mode", "yolo", "read-only"));
    expect(answeringAgent()).toBe("Helper");
    await expect(ask()).rejects.toThrow("stop here");
    expect(create.mock.calls[0]![0]).toMatchObject({
      projectRoot: "/p",
      ephemeral: true,
      promptOptimization: false,
      config: expect.arrayContaining([{ id: "mode", value: "read-only" }]),
    });
  });

  it("doesn't ask an agent that can't be kept from acting", async () => {
    install(option("model", "smart"), option("mode", "yolo"));
    await expect(ask()).rejects.toThrow("Helper can't be kept from making changes");
    expect(create).not.toHaveBeenCalled();
  });
});
