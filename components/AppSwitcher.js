"use client";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import AppBar from "./AppBar";

// The thin bar across the top of every page, shared in look and content with
// Notes, Tracker and Health: what the owner chose to keep in it, the rest under
// "More", and Ctrl+K. Here Ctrl+K offers CSCP's own pages and, through the
// browser's own Notes sign-in, searches Notes and Tracker and adds a task, a
// note or an issue to them. CSCP's server takes no part in that and holds no
// key to either app.
// Links follow the domain family the page was opened on (clashapp.online, or
// tuckertracker.com for networks that block .online). The family and the
// owner's choice are both read in the browser after load (every page here is
// prerendered, so the server cannot know either).
// Hidden in the full-screen Dock. Keep the hosts in step with lib/apps.ts in the Notes repo.
const HOSTS = {
  clashapp: {
    notes: "https://www.clashapp.online",
    tracker: "https://tracker.clashapp.online",
    cscp: "https://cscp.clashapp.online",
    health: "https://health.clashapp.online",
    tucker: "https://www.tuckertracker.com",
    sso: true,
  },
  tuckertracker: {
    notes: "https://notes.tuckertracker.com",
    tracker: "https://tracker.tuckertracker.com",
    cscp: "https://cscp.tuckertracker.com",
    health: "https://health.tuckertracker.com",
    tucker: "https://www.tuckertracker.com",
    sso: false,
  },
};

const PAGES = [
  { title: "Route", href: "/" },
  { title: "Dock", href: "/dock", hint: "card review" },
  { title: "Audio", href: "/audio" },
  { title: "Notes", href: "/notes", hint: "study notes" },
  { title: "Generate", href: "/generate" },
  { title: "Practice", href: "/practice" },
  { title: "Readiness", href: "/readiness" },
  { title: "Study Plan", href: "/plan" },
  { title: "How It Works", href: "/how-it-works" },
];

const WORDS = { here: "In CSCP", placeholder: "Search or jump, or type + to add a task, note or issue..." };

export function familyOf(host) {
  const name = (host || "").split(":")[0].toLowerCase();
  return name === "tuckertracker.com" || name.endsWith(".tuckertracker.com") ? "tuckertracker" : "clashapp";
}

export default function AppSwitcher() {
  const pathname = usePathname() || "/";
  const [family, setFamily] = useState("clashapp");
  useEffect(() => {
    setFamily(familyOf(window.location.hostname));
  }, []);
  if (pathname.startsWith("/dock")) return null;
  return <AppBar here="cscp" hosts={HOSTS[family] || HOSTS.clashapp} pages={PAGES} reach="everything" words={WORDS} />;
}
