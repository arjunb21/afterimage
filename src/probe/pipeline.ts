/**
 * The probing pipeline: from "a fact changed" to verdicts, stale episodes and re-probes.
 *
 *   change ──► questions (generated once) ──► queue, one entry per agent and question
 *   queue  ──► ask (within rate limits) ──► judge ──► evidence + episodes ──► events for alerts
 *
 * The queue lives in SQLite, so a restart or a night of downtime loses nothing: the scheduler
 * simply continues with what is due (catch-up). Rate limits are checked against the probes
 * actually stored: at most one question per `min_seconds_between_questions`, and at most
 * `max_questions_per_agent_per_day` in any 24 hours, per agent.
 */
import type { AgentConfig, ClientConfig } from "../config.ts";
import type { LlmClient } from "../llm/ollama.ts";
import type { ChangeRow, FactRow, QueuedProbe, Store } from "../store/store.ts";
import { generateQuestions, type QuestionInput } from "../ask/questions.ts";
import { judge, type JudgeInput, type Judgement } from "../judge/judge.ts";
import type { Language, Verdict } from "../types.ts";
import type { Prober, ProbeResult } from "./probers.ts";

export interface PipelineContext {
  store: Store;
  llm: LlmClient | undefined;
  questionModel: string;
  judgeModel: string;
  now: () => number;
  proberFor: (agent: AgentConfig) => Prober;
}

export type PipelineEventKind = "stale_opened" | "stale_fixed" | "cannot_probe" | "agent_error" | "spot_failed";

export interface PipelineEvent {
  kind: PipelineEventKind;
  clientId: string;
  agentId: string;
  changeId: number | null;
  factId: number | null;
  probeId: number | null;
  verdict?: Verdict;
  reason: string;
  /** For stale_fixed: how long the agent gave the old answer, from the first stale answer. */
  staleMs?: number;
}

const DAY = 86_400_000;
const MAX_ATTEMPTS = 5;
const CANNOT_PROBE_RETRY = DAY;

/** Enabled agents that are expected to know about this source. */
export function agentsCovering(client: ClientConfig, sourceId: string): AgentConfig[] {
  return client.agents.filter((a) => a.enabled && (!a.covers || a.covers.includes(sourceId)));
}

function questionInputOfChange(c: ChangeRow): QuestionInput {
  return { type: c.type, entity: c.entity, attribute: c.attribute, oldText: c.oldText, newText: c.newText, oldKeys: c.oldKeys, newKeys: c.newKeys };
}

function questionInputOfFact(f: FactRow): QuestionInput {
  return { type: "spot", entity: f.entity, attribute: f.attribute, oldText: null, newText: f.valueText, oldKeys: [], newKeys: f.valueKeys };
}

/**
 * Generates the questions for a change (once) and queues them for every agent that covers the
 * source, each agent only in its own languages. An open stale episode about an earlier version of
 * the same fact is closed as "superseded": the old answer it was about is no longer the question.
 */
export async function enqueueChange(ctx: PipelineContext, client: ClientConfig, change: ChangeRow): Promise<number> {
  const { store } = ctx;
  const clientId = client.client.id;
  let questions = store.questionsForChange(change.id);
  if (!questions.length) {
    const generated = await generateQuestions(questionInputOfChange(change), {
      languages: client.client.languages,
      count: client.probing.questions_per_change,
      llm: ctx.llm,
      model: ctx.questionModel,
      business: client.client.name,
    });
    const at = ctx.now();
    for (const q of generated) store.saveQuestion({ clientId, changeId: change.id, factId: null, lang: q.language, text: q.text, method: q.method, createdAt: at });
    questions = store.questionsForChange(change.id);
  }

  const now = ctx.now();
  for (const ep of store.listEpisodes({ clientId, open: true })) {
    const old = store.getChange(ep.changeId);
    if (old && old.id !== change.id && old.sourceId === change.sourceId && old.factKey === change.factKey) {
      store.closeEpisode(clientId, ep.agentId, ep.changeId, now, "superseded");
    }
  }

  let queued = 0;
  for (const agent of agentsCovering(client, change.sourceId)) {
    for (const q of questions) {
      if (!agent.languages.includes(q.lang)) continue;
      if (store.enqueueProbe({ clientId, agentId: agent.id, changeId: change.id, factId: null, questionId: q.id, purpose: "change", dueAt: now })) queued++;
    }
  }
  return queued;
}

/** Queues a re-probe for every open stale episode that is due, with the question it failed on. */
export async function enqueueReprobes(ctx: PipelineContext, client: ClientConfig): Promise<number> {
  const { store } = ctx;
  const clientId = client.client.id;
  const now = ctx.now();
  const enabled = new Set(client.agents.filter((a) => a.enabled).map((a) => a.id));
  let queued = 0;
  for (const ep of store.listEpisodes({ clientId, dueBefore: now })) {
    if (!enabled.has(ep.agentId)) continue;
    const failing = store.listProbes({ clientId, agentId: ep.agentId, changeId: ep.changeId, limit: 50 }).find((p) => p.verdict === "STALE" || p.verdict === "WRONG");
    if (!failing?.questionId) continue;
    if (store.enqueueProbe({ clientId, agentId: ep.agentId, changeId: ep.changeId, factId: null, questionId: failing.questionId, purpose: "reprobe", dueAt: now })) queued++;
  }
  return queued;
}

/**
 * Spot checks: every `schedule.spot_checks.every`, ask about the `facts` least recently checked
 * facts that did not change, to catch agents that were wrong all along.
 */
export async function enqueueSpotChecks(ctx: PipelineContext, client: ClientConfig, opts: { force?: boolean } = {}): Promise<number> {
  const { store } = ctx;
  const clientId = client.client.id;
  const now = ctx.now();
  const { every, facts: howMany } = client.schedule.spot_checks;
  const last = store.jobLastRun(clientId, "spot_checks");
  if (!opts.force && last !== null && now - last < every) return 0;

  const covered = new Set(client.sources.filter((s) => agentsCovering(client, s.id).length).map((s) => s.id));
  const alreadyQueued = new Set(store.queued(clientId).map((q) => q.factId));
  const candidates = store
    .currentFacts(clientId)
    .filter((f) => covered.has(f.sourceId) && f.valueKeys.length > 0 && !alreadyQueued.has(f.id))
    .map((f) => ({ f, checked: store.lastSpotCheck(f.id) ?? -1 }))
    .sort((a, b) => a.checked - b.checked || a.f.validFrom - b.f.validFrom || a.f.id - b.f.id)
    .slice(0, howMany);
  if (!candidates.length) return 0;

  let queued = 0;
  for (const [i, { f }] of candidates.entries()) {
    let questions = store.questionsForFact(f.id);
    if (!questions.length) {
      const generated = await generateQuestions(questionInputOfFact(f), {
        languages: client.client.languages,
        count: client.client.languages.length,
        llm: ctx.llm,
        model: ctx.questionModel,
        business: client.client.name,
      });
      for (const q of generated) store.saveQuestion({ clientId, changeId: null, factId: f.id, lang: q.language, text: q.text, method: q.method, createdAt: now });
      questions = store.questionsForFact(f.id);
    }
    for (const agent of agentsCovering(client, f.sourceId)) {
      const mine = questions.filter((q) => agent.languages.includes(q.lang));
      // One question per fact and agent; rotate the language so both get checked over time.
      const q = mine[i % Math.max(mine.length, 1)];
      if (q && store.enqueueProbe({ clientId, agentId: agent.id, changeId: null, factId: f.id, questionId: q.id, purpose: "spot_check", dueAt: now })) queued++;
    }
  }
  store.setJobRun(clientId, "spot_checks", now);
  return queued;
}

/** Whether the rate limits allow asking this agent now. */
export function rateAllows(store: Store, client: ClientConfig, agentId: string, now: number): boolean {
  const last = store.lastProbeAt(client.client.id, agentId);
  if (last !== null && now - last < client.probing.min_seconds_between_questions * 1000) return false;
  return store.probesSince(client.client.id, agentId, now - DAY) < client.probing.max_questions_per_agent_per_day;
}

function judgeInputFor(store: Store, item: QueuedProbe, question: string, answer: string): JudgeInput | undefined {
  if (item.changeId !== null) {
    const c = store.getChange(item.changeId);
    if (!c) return undefined;
    return { ...questionInputOfChange(c), question, answer };
  }
  if (item.factId !== null) {
    const f = store.getFact(item.factId);
    if (!f) return undefined;
    return { ...questionInputOfFact(f), question, answer };
  }
  return undefined;
}

/**
 * Asks at most one due question per agent (the rate limits decide), judges the answer, stores the
 * evidence and updates stale episodes. Returns what happened that alerts should be sent about.
 */
export async function runQueue(ctx: PipelineContext, client: ClientConfig): Promise<PipelineEvent[]> {
  const { store } = ctx;
  const clientId = client.client.id;
  const events: PipelineEvent[] = [];
  store.pruneQueue(clientId, client.agents.filter((a) => a.enabled).map((a) => a.id));

  for (const agent of client.agents.filter((a) => a.enabled)) {
    const now = ctx.now();
    const state = store.agentState(clientId, agent.id);
    if (state.nextAttemptAt !== null && state.nextAttemptAt > now) continue;
    if (!rateAllows(store, client, agent.id, now)) continue;
    const [item] = store.dueProbes(clientId, agent.id, now, 1);
    if (!item) continue;
    const question = store.getQuestion(item.questionId);
    if (!question) {
      store.removeQueued(item.id);
      continue;
    }

    const probeId = `${clientId}-${agent.id}-${item.id}-${now}`;
    let result: ProbeResult;
    try {
      result = await ctx.proberFor(agent).ask(question.text, { session: `afterimage-${item.id}-${now}`, probeId });
    } catch (e) {
      result = { status: "error", answer: null, reason: e instanceof Error ? e.message.split("\n")[0]! : "unknown error", latencyMs: 0, screenshot: null };
    }
    const askedAt = ctx.now();

    let judgement: Judgement | null = null;
    if (result.status === "answered" && result.answer !== null) {
      const input = judgeInputFor(store, item, question.text, result.answer);
      if (input) judgement = await judge(input, { llm: ctx.llm, model: ctx.judgeModel });
    }

    const savedProbeId = store.saveProbe({
      clientId,
      agentId: agent.id,
      changeId: item.changeId,
      factId: item.factId,
      questionId: item.questionId,
      purpose: item.purpose,
      lang: question.lang as Language,
      question: question.text,
      answer: result.answer,
      askedAt,
      durationMs: result.latencyMs,
      screenshot: result.screenshot,
      error: result.status === "answered" ? null : result.reason,
      verdict: judgement?.verdict ?? null,
      confidence: judgement?.confidence ?? null,
      judgeMethod: judgement?.method ?? null,
      judgeReason: judgement?.reason ?? null,
    });
    const base = { clientId, agentId: agent.id, changeId: item.changeId, factId: item.factId, probeId: savedProbeId };

    if (result.status === "cannot_probe") {
      store.setAgentState({ ...state, status: "cannot_probe", statusReason: result.reason, consecutiveFailures: 0, nextAttemptAt: askedAt + CANNOT_PROBE_RETRY, lastProbeAt: askedAt, lastError: result.reason });
      if (state.status !== "cannot_probe") events.push({ ...base, kind: "cannot_probe", reason: result.reason });
      continue;
    }

    if (result.status === "error" || !judgement) {
      const failures = state.consecutiveFailures + 1;
      const reason = result.status === "error" ? result.reason : "the answer could not be judged";
      if (item.attempts + 1 >= MAX_ATTEMPTS) store.removeQueued(item.id);
      else store.deferQueued(item.id, askedAt + Math.min(6 * 3_600_000, 60_000 * 2 ** (item.attempts + 1)), reason);
      store.setAgentState({
        ...state,
        status: failures >= 3 ? "error" : state.status === "cannot_probe" ? "ok" : state.status,
        statusReason: failures >= 3 ? reason : state.statusReason,
        consecutiveFailures: failures,
        nextAttemptAt: askedAt + Math.min(3_600_000, 60_000 * 2 ** (failures - 1)),
        lastProbeAt: askedAt,
        lastError: reason,
      });
      if (failures === 3) events.push({ ...base, kind: "agent_error", reason });
      if (item.purpose === "reprobe" && item.changeId !== null) {
        const ep = store.getEpisode(clientId, agent.id, item.changeId);
        if (ep && ep.closedAt === null) store.rescheduleEpisode(ep.id, askedAt + client.schedule.reprobe_stale_every);
      }
      continue;
    }

    store.removeQueued(item.id);
    store.setAgentState({ ...state, status: "ok", statusReason: null, consecutiveFailures: 0, nextAttemptAt: null, lastProbeAt: askedAt, lastError: null });
    const verdict = judgement.verdict;
    const bad = verdict === "STALE" || verdict === "WRONG";

    if (item.purpose === "spot_check") {
      if (bad) events.push({ ...base, kind: "spot_failed", verdict, reason: judgement.reason });
      continue;
    }
    if (item.changeId === null) continue;
    const next = askedAt + client.schedule.reprobe_stale_every;
    const episode = store.getEpisode(clientId, agent.id, item.changeId);
    if (bad && episode !== undefined && episode.closedAt !== null && (item.purpose === "change" || episode.closeReason === "superseded")) {
      // A leftover question about a change the agent was already found to have fixed, or about a
      // value the website has since replaced. Record the answer as evidence, but do not reopen:
      // only a re-probe of a fixed episode, or the newer change itself, opens one.
      continue;
    }
    if (bad) {
      if (store.recordStale(clientId, agent.id, item.changeId, verdict, askedAt, next)) events.push({ ...base, kind: "stale_opened", verdict, reason: judgement.reason });
    } else if (item.purpose === "reprobe") {
      if (verdict === "UP_TO_DATE") {
        const closed = store.closeEpisode(clientId, agent.id, item.changeId, askedAt, "fixed");
        if (closed) events.push({ ...base, kind: "stale_fixed", verdict, reason: judgement.reason, staleMs: askedAt - closed.openedAt });
      } else {
        const ep = store.getEpisode(clientId, agent.id, item.changeId);
        if (ep && ep.closedAt === null) store.rescheduleEpisode(ep.id, next);
      }
    }
  }
  return events;
}
