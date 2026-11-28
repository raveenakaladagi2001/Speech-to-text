import { useEffect, useReducer, useRef } from "react";
import { LiveEngine } from "./liveEngine.js";

/** Creates the live-recording engine once and re-renders the calling component whenever it changes. */
export function useLive(env) {
  const [, force] = useReducer((n) => n + 1, 0);
  const envRef = useRef(env);
  envRef.current = env;
  const ref = useRef(null);
  if (!ref.current) ref.current = new LiveEngine(() => envRef.current, force);
  useEffect(() => {
    const engine = ref.current;
    const onUnload = (e) => { if (engine.hasUnsavedWork) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", onUnload);
    return () => { window.removeEventListener("beforeunload", onUnload); engine.dispose(); };
  }, []);
  return ref.current;
}
