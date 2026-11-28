import { useRef, useState } from "react";
import { useApp } from "../AppContext.js";
import { api } from "../lib/api.js";
import { countWords } from "../lib/format.js";
import { Dialog } from "./Dialog.jsx";
import { Icon } from "./Icon.jsx";

/** Create / edit a transcription. `editor` is null when closed, else { id?, title, text, language, provider, duration, onSaved, key }. */
export function EditorDialog({ editor, onClose }) {
  return (
    <Dialog open={!!editor} onClose={onClose} className="dialog" aria-labelledby="editor-title">
      {editor && <EditorForm key={editor.key} editor={editor} onClose={onClose} />}
    </Dialog>
  );
}

function EditorForm({ editor, onClose }) {
  const { config, languages, toast, bump } = useApp();
  const lim = config.limits;
  const [title, setTitle] = useState(editor.title || "");
  const [text, setText] = useState(editor.text || "");
  const [language, setLanguage] = useState(editor.language || "auto");
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const titleRef = useRef(null);
  const textRef = useRef(null);

  const heading = editor.id ? "Edit transcription" : editor.text ? "Save transcription" : "New transcription";

  const validate = () => {
    const t = title.trim();
    const x = text.trim();
    const next = {};
    if (!t) next.title = "Title is required.";
    else if (t.length > lim.title_max_length) next.title = `Title must be at most ${lim.title_max_length} characters.`;
    if (!x) next.text = "Transcript text is required.";
    else if (x.length > lim.text_max_length) next.text = `Transcript must be at most ${lim.text_max_length.toLocaleString()} characters.`;
    setErrors(next);
    if (next.title) titleRef.current?.focus();
    else if (next.text) textRef.current?.focus();
    return !Object.keys(next).length;
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!validate()) return;
    const body = { title, text, language };
    setSaving(true);
    setFormError("");
    try {
      if (editor.id) await api(`/api/transcriptions/${editor.id}`, { method: "PATCH", body });
      else await api("/api/transcriptions", { method: "POST", body: { ...body, provider: editor.provider || "manual", duration_seconds: editor.duration || 0 } });
      onClose();
      if (editor.id) toast("Changes saved.", "success");
      editor.onSaved?.();
      bump();
    } catch (err) {
      const fields = {};
      for (const [f, m] of Object.entries(err.fieldErrors || {})) if (["title", "text", "language"].includes(f)) fields[f] = m;
      setErrors(fields);
      setFormError(err.message);
      setSaving(false);
    }
  };

  return (
    <form id="editor-form" className="dialog-body" noValidate onSubmit={submit}>
      <header className="dialog-header">
        <h2 id="editor-title">{heading}</h2>
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
      </header>

      {formError && <div id="editor-error" className="alert alert-error" role="alert">{formError}</div>}

      <div className="field">
        <label htmlFor="editor-title-input">Title <span className="req" aria-hidden="true">*</span></label>
        <input
          id="editor-title-input" ref={titleRef} name="title" className="input" type="text" required autoComplete="off" autoFocus
          aria-invalid={!!errors.title} aria-describedby="editor-title-error editor-title-count"
          value={title} onFocus={(e) => e.target.select()} onChange={(e) => { setTitle(e.target.value); setErrors((x) => ({ ...x, title: "" })); }}
        />
        <div className="field-foot">
          <span id="editor-title-error" className="field-error" aria-live="polite">{errors.title}</span>
          <span id="editor-title-count" className={`counter${title.length > lim.title_max_length ? " over" : ""}`}>{title.length}/{lim.title_max_length}</span>
        </div>
      </div>

      <div className="field">
        <label htmlFor="editor-language">Language</label>
        <select id="editor-language" name="language" className="input" aria-invalid={!!errors.language} value={language} onChange={(e) => setLanguage(e.target.value)}>
          {[...languages].map(([code, label]) => <option key={code} value={code}>{label}</option>)}
        </select>
        <div className="field-foot"><span id="editor-language-error" className="field-error" aria-live="polite">{errors.language}</span></div>
      </div>

      <div className="field">
        <label htmlFor="editor-text">Transcript <span className="req" aria-hidden="true">*</span></label>
        <textarea
          id="editor-text" ref={textRef} name="text" className="input textarea" rows={9} required
          aria-invalid={!!errors.text} aria-describedby="editor-text-error editor-text-count"
          value={text} onChange={(e) => { setText(e.target.value); setErrors((x) => ({ ...x, text: "" })); }}
        />
        <div className="field-foot">
          <span id="editor-text-error" className="field-error" aria-live="polite">{errors.text}</span>
          <span id="editor-text-count" className={`counter${text.length > lim.text_max_length ? " over" : ""}`}>
            {countWords(text).toLocaleString()} words · {text.length.toLocaleString()}/{lim.text_max_length.toLocaleString()}
          </span>
        </div>
      </div>

      <footer className="dialog-footer">
        <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button type="submit" id="editor-submit" className={`btn btn-primary${saving ? " is-busy" : ""}`} disabled={saving}>Save</button>
      </footer>
    </form>
  );
}
