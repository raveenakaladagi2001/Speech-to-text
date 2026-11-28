import { useApp } from "../AppContext.js";
import { IconLabel } from "./Icon.jsx";

/** "Listen" button: Listen -> Loading… -> Stop. `ttsKey` identifies which button owns the playing clip. */
export function TtsButton({ ttsKey, text, language, className, id, disabled }) {
  const { tts } = useApp();
  const mine = tts.key === ttsKey;
  const loading = mine && tts.phase === "loading";
  const playing = mine && tts.phase === "playing";
  return (
    <button
      id={id} type="button" className={`${className}${loading ? " is-busy" : ""}`} disabled={disabled}
      onClick={() => tts.toggle(ttsKey, text, language)}
    >
      <IconLabel name={loading ? "loader" : playing ? "stop" : "speaker"} label={loading ? "Loading…" : playing ? "Stop" : "Listen"} spin={loading} />
    </button>
  );
}
