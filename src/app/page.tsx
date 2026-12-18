"use client";

/*
 * Tester page. It posts the case to the same endpoint judges use and only animates
 * what comes back; nothing here changes the decision or the evidence.
 * Motion: Web Animations API + CSS + SVG. prefers-reduced-motion shows the end state.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { parseCase } from "../engine/parse";
import demo from "../../tests/fixtures/demo.json";
import cgpaDrops from "../../tests/fixtures/paired-cgpa-drops.json";
import misleading from "../../tests/fixtures/paired-misleading-message.json";
import conflict from "../../tests/fixtures/paired-equal-authority-conflict.json";
import noise from "../../tests/fixtures/adversarial-noise-30.json";

const EXAMPLES = [
  { label: "Demo", req: demo.request },
  { label: "CGPA drops", req: cgpaDrops.request },
  { label: "Misleading email", req: misleading.request },
  { label: "Conflicting records", req: conflict.request },
  { label: "30 records", req: noise.request },
];

type TraceRecord = { id: string; kind: string; status: string; authority: string };
type Check = { field: string; status: string; policyIds: string[]; factIds: string[] };
type Result = {
  decision: "eligible" | "ineligible" | "insufficient_info";
  evidence: string[];
  rationale?: string[];
  trace?: { extractor?: string; model?: string | null; records?: TraceRecord[]; set_aside?: { id: string; reason: string }[]; checks?: Check[] };
};
type Doc = { id: string; text: string };

const pretty = (o: unknown) => JSON.stringify(o, null, 2);
const STAMP: Record<Result["decision"], string> = { eligible: "Eligible", ineligible: "Ineligible", insufficient_info: "Insufficient info" };
const KIND: Record<string, string> = { policy: "policy", student_fact: "record", correction: "correction", message: "message", other: "note" };
const EASE = "cubic-bezier(.2,.7,.2,1)";
const CARD_W = 132;

/** Small, stable tilt per record so the file looks handled, never more than one degree. */
function tilt(id: string, i: number) {
  let h = i * 31;
  for (const c of id) h = (h * 33 + c.charCodeAt(0)) % 997;
  return ((h % 200) - 100) / 100; // -1..1 deg
}

export default function Home() {
  const [text, setText] = useState(pretty(demo.request));
  const [active, setActive] = useState("Demo");
  const [result, setResult] = useState<Result | null>(null);
  const [runDocs, setRunDocs] = useState<Doc[]>([]);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [ms, setMs] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [count, setCount] = useState(0);
  const [runId, setRunId] = useState(0);
  const [fileW, setFileW] = useState(800);

  const stageRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  const threadRef = useRef<SVGPathElement>(null);
  const timers = useRef<number[]>([]);

  // Live view of the records being edited (same parser as the API, display only).
  const liveDocs: Doc[] = useMemo(() => parseCase(text).documents.map((d) => ({ id: d.id, text: d.text })), [text]);
  const docs = result ? runDocs : liveDocs;

  const kindOf = useCallback((id: string) => KIND[result?.trace?.records?.find((r) => r.id === id)?.kind ?? ""] ?? "record", [result]);
  const setAside = useMemo(() => new Map((result?.trace?.set_aside ?? []).map((s) => [s.id, s.reason])), [result]);
  const cited = useMemo(() => new Set(result?.evidence ?? []), [result]);
  const failedIds = useMemo(() => new Set((result?.trace?.checks ?? []).filter((c) => c.status === "failed").flatMap((c) => c.factIds)), [result]);

  // File geometry: cards overlap like a card file when there are many.
  useEffect(() => {
    const el = fileRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setFileW(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const n = docs.length;
  const step = n > 1 ? Math.max(30, Math.min(CARD_W + 16, (fileW - CARD_W - 8) / (n - 1))) : 0;
  const innerW = Math.max(fileW, CARD_W + step * Math.max(0, n - 1) + 8);

  const drawThread = useCallback(() => {
    const line = lineRef.current;
    const path = threadRef.current;
    if (!line || !path) return;
    const box = line.getBoundingClientRect();
    const pts = [...line.querySelectorAll<HTMLElement>(".lcard")].map((c) => {
      const r = c.getBoundingClientRect();
      return { x: r.left - box.left + r.width / 2, y: r.top - box.top + 1 };
    });
    if (pts.length < 2) {
      path.setAttribute("d", "");
      return;
    }
    let d = `M ${pts[0].x} ${pts[0].y}`;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const lift = Math.min(26, Math.abs(b.x - a.x) * 0.18 + 10);
      d += ` C ${a.x + (b.x - a.x) / 3} ${Math.min(a.y, b.y) - lift}, ${a.x + (2 * (b.x - a.x)) / 3} ${Math.min(a.y, b.y) - lift}, ${b.x} ${b.y}`;
    }
    path.setAttribute("d", d);
  }, []);

  useEffect(() => {
    window.addEventListener("resize", drawThread);
    return () => window.removeEventListener("resize", drawThread);
  }, [drawThread]);

  const clearTimers = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };

  const skip = useCallback(() => {
    clearTimers();
    stageRef.current?.getAnimations({ subtree: true }).forEach((a) => a.finish());
    setCount(result?.evidence.length ?? 0);
    setPlaying(false);
  }, [result]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && playing) skip();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [playing, skip]);

  // The motion sequence. Runs after the final state has rendered; every animation
  // plays *into* that state, so skipping (finish) or reduced motion lands on the same picture.
  useLayoutEffect(() => {
    if (!runId || !result) return;
    drawThread();
    clearTimers();
    const total = result.evidence.length;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      setCount(total);
      setPlaying(false);
      return;
    }
    const root = stageRef.current!;
    const cards = [...root.querySelectorAll<HTMLElement>(".file .card")];
    const stagger = Math.min(28, 600 / Math.max(1, cards.length));

    // Measure the rise (FLIP) before any animation moves a card.
    const lcards = [...root.querySelectorAll<HTMLElement>(".lcard")];
    const flips = lcards.map((lc) => {
      const src = root.querySelector<HTMLElement>(`.file .card[data-id="${CSS.escape(lc.dataset.id ?? "")}"]`);
      if (!src) return null;
      const a = src.getBoundingClientRect();
      const b = lc.getBoundingClientRect();
      return { src, dx: a.left - b.left, dy: a.top - b.top, s: a.width / b.width };
    });

    // 1. Deal the cards onto the file.
    cards.forEach((c, i) => {
      const r = c.dataset.tilt ?? "0";
      c.animate(
        [
          { opacity: 0, transform: `translate(-24px, -26px) rotate(${Number(r) * 4}deg)` },
          { opacity: 1, transform: `rotate(${r}deg)` },
        ],
        { duration: 320, delay: i * stagger, easing: EASE, fill: "backwards" },
      );
    });
    const dealt = 320 + stagger * Math.max(0, cards.length - 1);

    // 2. A scan line sweeps the file.
    const scan = root.querySelector<HTMLElement>(".scan");
    const inner = root.querySelector<HTMLElement>(".file-inner");
    if (scan && inner) {
      scan.animate(
        [
          { transform: "translateX(0)", opacity: 0 },
          { opacity: 0.85, offset: 0.06 },
          { opacity: 0.85, offset: 0.94 },
          { transform: `translateX(${inner.scrollWidth}px)`, opacity: 0 },
        ],
        { duration: 650, delay: Math.max(500, dealt - 200), easing: "linear", fill: "both" },
      );
    }
    const t1 = Math.max(1100, dealt + 250);

    // 3. Drafts, hearsay and superseded records get an ink strike and fade.
    root.querySelectorAll<HTMLElement>(".file .card.struck").forEach((c, k) => {
      c.animate([{ opacity: 1 }, { opacity: 0.4 }], { duration: 260, delay: t1 + k * 45, easing: "ease-out", fill: "backwards" });
      const p = c.querySelector("path");
      p?.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 220, delay: t1 + k * 45, easing: "ease-in", fill: "backwards" });
    });
    const t2 = t1 + 420;

    // 4. A proven disqualifier shakes once.
    root.querySelectorAll<HTMLElement>(".file .card.disq").forEach((c) => {
      const r = c.dataset.tilt ?? "0";
      c.animate(
        [0, -5, 4, -3, 2, 0].map((x) => ({ transform: `translateX(${x}px) rotate(${r}deg)` })),
        { duration: 360, delay: t2, easing: "ease-in-out" },
      );
    });
    const t3 = t2 + 300;

    // 5. The cited cards rise from the file onto the proof line (FLIP), then the thread is drawn.
    lcards.forEach((lc, k) => {
      const f = flips[k];
      if (!f) return;
      lc.animate(
        [
          { transform: `translate(${f.dx}px, ${f.dy}px) scale(${f.s})`, opacity: 0 },
          { opacity: 1, offset: 0.3 },
          { transform: "none", opacity: 1 },
        ],
        { duration: 540, delay: t3 + k * 90, easing: EASE, fill: "backwards" },
      );
      f.src.querySelectorAll<HTMLElement>(".top, .txt").forEach((el) =>
        el.animate([{ opacity: 1 }, { opacity: 0.22 }], { duration: 200, delay: t3 + k * 90, fill: "backwards" }),
      );
    });
    const t4 = t3 + 540 + Math.max(0, lcards.length - 1) * 90 - 120;
    threadRef.current?.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 420, delay: t4, easing: "ease-in-out", fill: "backwards" });

    // 6. The decision stamps in with a small overshoot and a two-degree tilt.
    const t5 = t4 + 340;
    const stamp = root.querySelector<HTMLElement>(".stamp");
    const anim = stamp?.animate(
      [
        { opacity: 0, transform: "rotate(-2deg) scale(1.7)" },
        { opacity: 1, transform: "rotate(-2deg) scale(0.94)", offset: 0.72 },
        { opacity: 1, transform: "rotate(-2deg) scale(1)" },
      ],
      { duration: 380, delay: t5, easing: "cubic-bezier(.3,0,.3,1)", fill: "backwards" },
    );

    // 7. The evidence counter ticks up to the number cited.
    setCount(0);
    for (let i = 1; i <= total; i++) timers.current.push(window.setTimeout(() => setCount(i), t5 + (i * 380) / total));
    setPlaying(true);
    anim?.finished.then(() => setPlaying(false)).catch(() => undefined);
    timers.current.push(window.setTimeout(() => setPlaying(false), t5 + 450));
    return clearTimers;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);

  async function run() {
    setBusy(true);
    setErr(null);
    const sent = text;
    const t0 = performance.now();
    try {
      const res = await fetch("/api/context-war?debug=1", { method: "POST", headers: { "Content-Type": "application/json" }, body: sent });
      const body = (await res.json()) as Result;
      setMs(Math.round(performance.now() - t0));
      setRunDocs(parseCase(sent).documents.map((d) => ({ id: d.id, text: d.text })));
      setResult(body);
      setRunId((r) => r + 1);
    } catch (e) {
      setErr(`The endpoint did not answer: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  function load(label: string, req: unknown) {
    skip();
    setActive(label);
    setText(pretty(req));
    setResult(null);
    setCount(0);
  }

  function edit(v: string) {
    if (result) skip();
    setText(v);
    setActive("");
    setResult(null);
    setCount(0);
  }

  const citedDocs = (result?.evidence ?? []).map((id) => docs.find((d) => d.id === id) ?? { id, text: "" });
  const modelIds = (result?.trace as { model_records?: string[] } | undefined)?.model_records ?? [];
  const extractor =
    result?.trace?.extractor === "rules+model"
      ? `the rules, with ${result.trace.model ?? "a model"} reading ${modelIds.join(", ")}`
      : "the rule-based extractor";

  return (
    <div className="wrap">
      <header className="mast">
        <span className="label"><b>Proofline</b> · Context War</span>
        <span className="label">POST /api/context-war</span>
      </header>

      <section className="head">
        <h1>Which records prove it?</h1>
        <p>
          A case is a question and up to thirty short records. Proofline decides whether the student qualifies for the drive,
          sets aside drafts, hearsay and superseded entries, and cites the fewest records that settle the answer.
        </p>
      </section>

      <div className="grid">
        <section aria-labelledby="case-h">
          <div className="panel-title">
            <h2 id="case-h" className="label" style={{ margin: 0 }}>The case</h2>
            <span className="label">JSON</span>
          </div>
          <div className="chips" role="group" aria-label="Example cases">
            {EXAMPLES.map((e) => (
              <button key={e.label} type="button" className="chip" aria-pressed={active === e.label} onClick={() => load(e.label, e.req)}>
                {e.label}
              </button>
            ))}
          </div>
          <label htmlFor="case" className="sr-only">Case JSON: case_id, question and documents</label>
          <textarea id="case" className="case" spellCheck={false} value={text} onChange={(e) => edit(e.target.value)} />
          <div className="actions">
            <button type="button" className="btn" onClick={run} disabled={busy}>{busy ? "Running…" : "Run"}</button>
            {playing && (
              <button type="button" className="btn ghost" onClick={skip}>Skip animation</button>
            )}
          </div>
          <p className="hint">
            Change one fact, for example a CGPA, and run again. The page posts to the same endpoint the judges call and shows its answer unchanged.
          </p>
          {err && <p className="err" role="alert">{err}</p>}
        </section>

        <section aria-labelledby="stage-h" ref={stageRef}>
          <div className="panel-title">
            <h2 id="stage-h" className="label" style={{ margin: 0 }}>The file</h2>
            <span className="label">{n} record{n === 1 ? "" : "s"}</span>
          </div>

          <div className={step && step < 72 ? "file dense" : "file"} ref={fileRef}>
            <div className="file-inner" style={{ width: innerW }}>
              <ol aria-label="Records in the case">
                {docs.map((d, i) => {
                  const r = tilt(d.id, i);
                  const reason = setAside.get(d.id);
                  const cls = ["card", reason ? "struck" : "", cited.has(d.id) ? "lifted" : "", failedIds.has(d.id) ? "disq" : ""].join(" ");
                  return (
                    <li
                      key={`${runId}-${d.id}`}
                      className={cls}
                      data-id={d.id}
                      data-tilt={r.toFixed(2)}
                      tabIndex={0}
                      title={reason ? `Set aside: ${reason}` : cited.has(d.id) ? "Cited" : undefined}
                      aria-label={`${d.id}${reason ? `, set aside: ${reason}` : cited.has(d.id) ? ", cited" : ""}. ${d.text}`}
                      style={{ left: 4 + i * step, transform: `rotate(${r.toFixed(2)}deg)`, zIndex: i + 1 }}
                    >
                      <div className="top">
                        <span className="id">{d.id}</span>
                        <span className="kind">{result ? kindOf(d.id) : ""}</span>
                      </div>
                      <div className="txt">{d.text}</div>
                      <svg className="strike" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                        <path d="M 6 58 L 94 40" pathLength={1} vectorEffect="non-scaling-stroke" />
                      </svg>
                    </li>
                  );
                })}
              </ol>
              <div className="scan" aria-hidden="true" />
            </div>
          </div>

          <div className="panel-title" style={{ marginTop: 28 }}>
            <h2 className="label" style={{ margin: 0 }}>The proof line</h2>
            <span className="label">cited records</span>
          </div>
          <div className="line-wrap">
            <div className="line" ref={lineRef}>
              <svg className="thread" aria-hidden="true">
                <path ref={threadRef} pathLength={1} />
              </svg>
              {result ? (
                citedDocs.map((d) => (
                  <article key={`${runId}-${d.id}`} className="lcard" data-id={d.id}>
                    <span className="id">{d.id}</span>
                    <span className="kind">{kindOf(d.id)}</span>
                    <p>{d.text}</p>
                  </article>
                ))
              ) : (
                <p className="empty">Run the case to pull the proving records onto the line.</p>
              )}
            </div>
          </div>

          {result && (
            <>
              <div className="verdict">
                <span className="stamp">{STAMP[result.decision]}</span>
                <div className="counter" aria-hidden="true">
                  <span className="n">{count}</span>
                  <span className="of">/ 5</span>
                  <span className="note">5 at most; every extra ID costs points.</span>
                </div>
              </div>
              <p className="sr-only" role="status">
                {STAMP[result.decision]}. Evidence: {result.evidence.join(", ")}.
              </p>
              <p className="meta">
                <span className="mono">{`{"decision":"${result.decision}","evidence":${JSON.stringify(result.evidence)}}`}</span>
                <br />
                {ms !== null && <>Answered in {(ms / 1000).toFixed(1)} s. </>}Facts read by {extractor}; the decision is made by code.
              </p>
              <details className="why">
                <summary>Why</summary>
                <ol>
                  {(result.rationale ?? []).map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ol>
              </details>
            </>
          )}
        </section>
      </div>

      <footer className="foot">
        <span className="label">A model only extracts facts. Code applies the rules.</span>
        <a className="label" href="https://github.com/anasha172/proofline">Source on GitHub</a>
      </footer>
    </div>
  );
}
