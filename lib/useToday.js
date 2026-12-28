"use client";
import { useEffect, useState } from "react";
import { dayStr } from "./constants";

// Today's date where the person is. Keeps up when the app is left open past
// midnight, or reopened on a later day or in another time zone.
export function useToday() {
  const [today, setToday] = useState(() => dayStr(new Date()));

  useEffect(() => {
    const check = () => setToday(dayStr(new Date()));
    const timer = setInterval(check, 60 * 1000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  return today;
}
