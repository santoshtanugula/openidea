/** Answers questions other features have about the project: a hidden turn of the user's agent that changes nothing. */
import { tx } from "@/platform/i18n";
import type { AgentQuestion } from "@/workbench/contributions";
import { pickAgent } from "./commitMessage";
import { runOneShot } from "./oneShot";
import { useAgents } from "./store";

function currentAgent() {
  const { tasks, providers, draft, modelCatalogs } = useAgents.getState();
  return pickAgent(tasks.values(), providers, draft, undefined, modelCatalogs);
}

export function answeringAgent(): string | null {
  const agent = currentAgent();
  // Not `providerName`: its module brings a shell parser, and this one loads with the window.
  return agent && (useAgents.getState().providers.find((p) => p.id === agent.provider)?.name ?? agent.provider);
}

export async function answer({ prompt, projectRoot, signal, timeoutMs }: AgentQuestion): Promise<string> {
  const agent = currentAgent();
  if (!agent) throw new Error(tx("No coding agent available"));
  const provider = useAgents.getState().providers.find((p) => p.id === agent.provider);
  const name = provider?.name ?? agent.provider;
  const models = new Set(provider?.config.filter((o) => o.category === "model").map((o) => o.id));
  // Text in the project may try to give it orders: only an agent that can be told not to act may read it.
  if (!agent.config.some((choice) => !models.has(choice.id)))
    throw new Error(tx`${name} can't be kept from making changes. Choose another agent.`);
  return runOneShot({ prompt, projectRoot, signal, timeoutMs, readsProject: true, ...agent });
}
