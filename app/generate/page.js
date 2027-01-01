"use client";
import { useState } from "react";
import { useSession } from "../../lib/useSession";
import Auth from "../../components/Auth";
import NavBar from "../../components/NavBar";
import CardGenerator from "../../components/CardGenerator";
import ModuleGenerator from "../../components/ModuleGenerator";

const VIEWS = [["lesson", "One lesson"], ["module", "Whole module"]];

export default function GeneratePage() {
  const session = useSession();
  const [view, setView] = useState("lesson");
  if (session === undefined) return <div className="wrap"><p className="empty">Loading…</p></div>;
  if (!session) return <Auth />;

  // Both stay on the page, so switching doesn't lose work in progress.
  return (
    <div className="wrap">
      <NavBar active="generate" />
      <div className="row" style={{ marginBottom: 14 }}>
        {VIEWS.map(([key, label]) => (
          <button key={key} className={view === key ? "small" : "ghost small"} aria-pressed={view === key} onClick={() => setView(key)}>{label}</button>
        ))}
      </div>
      <div hidden={view !== "lesson"}><CardGenerator session={session} /></div>
      <div hidden={view !== "module"}><ModuleGenerator session={session} /></div>
    </div>
  );
}
