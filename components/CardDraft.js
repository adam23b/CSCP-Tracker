"use client";

const PRIORITY_LABEL = { high: "High-yield", medium: "Medium", low: "Low" };

// One generated card, to check and edit before it is saved.
// pictures: [{ n, url, caption }]. topics: the only topics allowed, if known.
export default function CardDraft({ card: c, pictures, topics, onChange, onRemove }) {
  const picture = pictures.find((p) => p.n === c.diagram);
  return (
    <div className={`gen-card ${c.keep ? "" : "gen-card-off"}`}>
      <div className="gen-card-head">
        <label className="gen-keep">
          <input type="checkbox" checked={c.keep} onChange={() => onChange("keep", !c.keep)} />
          Keep
        </label>
        <div className="gen-head-right">
          <span className={`gen-prio gen-prio-${c.exam_priority}`} title={c.priority_reason || ""}>
            {PRIORITY_LABEL[c.exam_priority] || c.exam_priority}
          </span>
          <button className="danger small" onClick={onRemove}>Remove</button>
        </div>
      </div>

      <div className="gen-meta-row">
        {topics ? (
          <select className="gen-topic" aria-label="Topic" value={c.topic} onChange={(e) => onChange("topic", e.target.value)}>
            {topics.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        ) : (
          <input className="gen-topic" value={c.topic} placeholder="Topic" onChange={(e) => onChange("topic", e.target.value)} />
        )}
        <select
          className="gen-prio-select"
          aria-label="Exam priority"
          value={c.exam_priority}
          onChange={(e) => onChange("exam_priority", e.target.value)}
        >
          <option value="high">High-yield</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
      </div>

      <label className="gen-field-label">Front</label>
      <textarea className="gen-field" value={c.front} onChange={(e) => onChange("front", e.target.value)} placeholder="Question / prompt" />
      <label className="gen-field-label">Back</label>
      <textarea className="gen-field" value={c.back} onChange={(e) => onChange("back", e.target.value)} placeholder="Answer" />
      {pictures.length > 0 && (
        <>
          <label className="gen-field-label">Diagram</label>
          <div className="gen-diagram">
            <select value={picture ? c.diagram : 0} onChange={(e) => onChange("diagram", Number(e.target.value))}>
              <option value={0}>None</option>
              {pictures.map((p) => <option key={p.n} value={p.n}>{p.n}. {p.caption || "Picture"}</option>)}
            </select>
            {picture && (
              <div style={{ width: "100%" }}>
                <img src={picture.url} alt="" />
                <label className="gen-summarize" style={{ marginTop: 6 }}>
                  <input
                    type="checkbox"
                    checked={!!c.diagram_with_question}
                    onChange={(e) => onChange("diagram_with_question", e.target.checked)}
                  />
                  Show it with the question, not only with the answer
                </label>
              </div>
            )}
          </div>
        </>
      )}
      {c.priority_reason && <div className="gen-reason">Why this priority: {c.priority_reason}</div>}
    </div>
  );
}
