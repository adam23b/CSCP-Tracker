"use client";
import { useEffect, useState } from "react";

// A picture over the whole screen. Tap it to zoom in and drag around, tap again to fit.
export default function PictureViewer({ src, onClose }) {
  const [big, setBig] = useState(false);

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="viewer" role="dialog" aria-label="Diagram">
      <div className="viewer-bar">
        <span>{big ? "Drag to look around, tap to fit" : "Tap to zoom in"}</span>
        <button className="ghost small" onClick={onClose}>Close</button>
      </div>
      <div className="viewer-scroll">
        <img className={big ? "viewer-big" : "viewer-fit"} src={src} alt="Diagram" onClick={() => setBig((b) => !b)} />
      </div>
    </div>
  );
}
