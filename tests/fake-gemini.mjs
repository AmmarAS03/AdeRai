// A stand-in for the Gemini API, so the app can be tested without a key or quota.
// It answers from simple rules on the last user message and records every request.
import { createServer } from "node:http";

const DIMENSIONS = 768;

/** Bag-of-words vectors: texts that share words come out similar. */
function embedding(text) {
  const v = new Array(DIMENSIONS).fill(0);
  for (const word of text.toLowerCase().match(/[a-z]+/g) ?? []) {
    let h = 7;
    for (const c of word) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    v[h % DIMENSIONS] += 1;
  }
  return v;
}

function reply(body) {
  const system = JSON.stringify(body.systemInstruction ?? "");
  const last = body.contents.at(-1);
  const results = last.parts.filter((p) => p.functionResponse);
  if (results.length) return [{ text: `Done. ${JSON.stringify(results[0].functionResponse.response)}` }];

  const text = last.parts.at(-1).text ?? ""; // Past conversations come in a part of their own, before the message.
  const call = (name, args) => [{ functionCall: { name, args }, thoughtSignature: "c2lnbmF0dXJl" }];
  const kneeId = system.match(/health\.md(?:: titles only)?\\n- \[([0-9a-f]{5})\]/)?.[1];
  const today = system.match(/Today is \w+ (\d{4}-\d{2}-\d{2})/)?.[1];
  const knee = { file: "health.md", title: "Left knee hurts on deep squats" };

  if (text.includes("my knee hurts")) return call("remember", { ...knee, content: "Left knee pain below parallel." });
  if (text.includes("knee is better")) return call("correct_memory", { id: kneeId, title: "Left knee recovered", content: `[${kneeId}] Left knee: Knee pain has gone.` });
  if (text.includes("forget my knee")) return call("delete_memory", { reason: "they_asked", about: "their knee", id: kneeId });
  if (text.includes("open:")) return call("recall", { query: text.split("open:")[1].trim() });
  if (text.includes("tried for the race")) return call("remember", { file: "projects/crit-race.md", file_about: "The criterium and what works for it", title: "Gels before the start", content: "One gel 20 minutes before worked." });
  if (text.includes("bad file name")) return call("remember", { file: "../secrets.md", title: "Nope", content: "Nope." });
  if (text.includes("I squatted")) {
    const sets = [1, 2, 3].map(() => ({ exercise: "Squat", reps: 5, weight_kg: 80 }));
    return call("log_workout", { performed_on: today, title: "Leg day", sets });
  }
  if (text.includes("knee healed")) return call("mark_healed", { id: kneeId, healed_on: today, title: "Left knee, healed", content: "Hurt on deep squats; healed." });
  if (text.includes("I want to race")) return call("save_goal", { title: "Race the spring criterium", detail: "Finish in the bunch.", date_meaning: "day_of_the_event", target_date: "2099-03-04" });
  if (text.includes("I fly on the 20th")) return call("save_goal", { title: "Team relay", detail: "Last leg.", date_meaning: "travel_or_training_start", target_date: "2099-02-20" });
  if (text.includes("note that")) return call("write_journal", { observation: "Power faded late.", advice: "Eat earlier." });
  if (text.includes("swap today")) return call("change_plan", { sessions: [{ date: today, sport: "strength", title: "Dumbbell session", detail: "Rows 3 x 10.", minutes: 40, intensity: "moderate" }] });
  if (text.includes("mislabelled")) return call("change_plan", { sessions: [{ date: today, sport: "cycling", title: "Indoor openers", detail: "After your [long ride](#last-ride): 4x30-second hard power bursts. | watt targets: Watts: 30 s efforts 1 to 2 W.", minutes: 60, intensity: "moderate" }] });
  if (text.includes("two hard days")) return call("change_plan", { sessions: [0, 1].map((n) => ({ date: new Date(Date.parse(today) + n * 86400_000).toISOString().slice(0, 10), sport: "cycling", title: "Too much", detail: "Sprints.", minutes: 60, intensity: "hard" })) });
  if (text.includes("change yesterday")) return call("change_plan", { sessions: [{ date: "2020-01-01", sport: "rest", title: "Rest", detail: "Rest.", minutes: 0, intensity: "rest" }] });
  if (text.includes("my flight")) return call("change_plan", { important_dates: [{ date: "2099-02-20", title: "Fly to Portugal", kind: "travel" }] });
  return [{ text: "Hello from the fake coach." }];
}

/** A hard ride, then a rest day, and so on. The unsafe version is hard every day. */
function planFor(body, unsafe) {
  const dates = [...body.contents[0].parts[0].text.split("</dates_to_plan>")[0].matchAll(/^(\d{4}-\d\d-\d\d) /gm)].map((m) => m[1]);
  return dates.map((date, i) => i % 2 && !unsafe
    ? { date, sport: "rest", title: "Rest day", detail: "Recover.", minutes: 0, intensity: "rest" }
    : { date, sport: "cycling", title: "Sprint intervals", detail: "6 x 15 s.", minutes: 60, intensity: "hard" });
}

/** Erases every sentence and entry that mentions a knee. */
function forgetKnee(sent) {
  if (!/forget my knee/.test(sent.split("</request>")[0])) return { forget_asked: false, sentences: [], entries: [] };
  return {
    forget_asked: true,
    sentences: [...sent.matchAll(/^(m\d+\.\d+) .*knee.*$/gim)].map((m) => ({ code: m[1], keep: "" })),
    entries: [...sent.matchAll(/^(e\d+) .*knee.*$/gim)].map((m) => ({ code: m[1], title: "", content: "" })),
  };
}

export function startFakeGemini(port) {
  const requests = [];
  const state = { requests, failNext: 0, cutOffNext: false, unsafePlans: 0, dream: () => [], facts: () => [], forgetting: [], forget: forgetKnee, limits: [], delay: "1s" };
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || "{}");
    if (req.url.includes(":embedContent")) {
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify({ embedding: { values: embedding(body.content.parts.map((p) => p.text).join(" ")) } }));
    }
    // Runs in the background after a reply, so it is kept apart from the requests the tests look at.
    if (JSON.stringify(body.systemInstruction ?? "").includes("forgot to write something down")) {
      res.setHeader("content-type", "application/json");
      const text = JSON.stringify({ facts: state.facts(body.contents[0].parts[0].text) });
      return res.end(JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP", index: 0 }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } }));
    }
    if (JSON.stringify(body.systemInstruction ?? "").includes("asked their fitness coach to forget")) {
      const sent = body.contents[0].parts[0].text;
      state.forgetting.push(sent);
      res.setHeader("content-type", "application/json");
      const text = JSON.stringify(state.forget(sent));
      return res.end(JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP", index: 0 }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } }));
    }
    requests.push(body);
    // Each entry is for one coming request: null lets it through.
    const limit = state.limits.shift();
    if (limit) {
      res.writeHead(429, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: { code: 429, message: "You exceeded your current quota", status: "RESOURCE_EXHAUSTED", details: [
        { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: `GenerateRequestsPer${limit}PerProjectPerModel-FreeTier` }] },
        { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: state.delay },
      ] } }));
    }
    if (state.failNext) {
      res.writeHead(state.failNext, { "content-type": "application/json" });
      const status = state.failNext;
      state.failNext = 0;
      return res.end(JSON.stringify({ error: { code: status, message: "fake failure", status: "INVALID_ARGUMENT" } }));
    }
    if (JSON.stringify(body.systemInstruction ?? "").includes("You tidy a fitness coach")) {
      res.setHeader("content-type", "application/json");
      const text = JSON.stringify({ said: [], changes: state.dream(body.contents[0].parts[0].text) });
      return res.end(JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP", index: 0 }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } }));
    }
    if (!req.url.includes(":streamGenerateContent")) {
      const unsafe = state.unsafePlans > 0;
      if (unsafe) state.unsafePlans--;
      res.setHeader("content-type", "application/json");
      const text = JSON.stringify({ sessions: planFor(body, unsafe) });
      return res.end(JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP", index: 0 }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } }));
    }
    res.setHeader("content-type", "text/event-stream");
    if (state.cutOffNext) {
      state.cutOffNext = false;
      const start = { candidates: [{ content: { role: "model", parts: [{ text: "Half a rep" }] }, index: 0 }] };
      const failure = { error: { code: 503, message: "high demand", status: "UNAVAILABLE" } };
      return res.end(`data: ${JSON.stringify(start)}\n\ndata: ${JSON.stringify(failure)}\n\n`);
    }
    const chunk = {
      candidates: [{ content: { role: "model", parts: reply(body) }, finishReason: "STOP", index: 0 }],
      usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
    };
    res.end(`data: ${JSON.stringify(chunk)}\n\n`);
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ ...state, state, close: () => server.close() })));
}
