import { useEffect, useState } from "react";
import { toast } from "sonner";

import { api } from "../../lib/api";
import {
  draftToModelPresetPayload,
  getEmptyModelPresetDraft,
  modelPresetConfigToDraft,
} from "../../lib/drafts";
import { notifyError } from "../../lib/errors";
import type { ModelPreset, ModelPresetConfig, ModelPresetDraft } from "../../types";
import { ReasoningEffortField } from "../ReasoningEffortField";

type Mode = "view" | "edit" | "create";

type ModelPresetsDialogProps = {
  modelPresets: ModelPreset[];
  onClose: () => void;
  /** Reload the preset list in the parent; resolves once the new list is available. */
  onChanged: () => Promise<void>;
};

function PresetFields({
  draft,
  setDraft,
  showLabel = true,
}: {
  draft: ModelPresetDraft;
  setDraft: (update: (current: ModelPresetDraft) => ModelPresetDraft) => void;
  showLabel?: boolean;
}) {
  const update = (patch: Partial<ModelPresetDraft>) => setDraft((current) => ({ ...current, ...patch }));
  return (
    <>
      {showLabel ? (
        <label>
          <span>Label</span>
          <input value={draft.label} onChange={(event) => update({ label: event.target.value })} placeholder="optional" />
        </label>
      ) : null}
      <label>
        <span>Model</span>
        <input
          value={draft.model}
          onChange={(event) => update({ model: event.target.value })}
          placeholder="anthropic/claude-sonnet-4-5"
        />
      </label>
      <label>
        <span>Provider</span>
        <input value={draft.provider} onChange={(event) => update({ provider: event.target.value })} placeholder="auto" />
      </label>
      <ReasoningEffortField
        value={draft.reasoning_effort}
        onChange={(value) => update({ reasoning_effort: value })}
        inheritLabel="Provider default"
      />
      <label>
        <span>Temperature</span>
        <input
          type="number"
          min="0"
          max="2"
          step="0.05"
          value={draft.temperature}
          onChange={(event) => update({ temperature: event.target.value })}
        />
      </label>
      <label>
        <span>Max tokens</span>
        <input
          type="number"
          min="1"
          step="1"
          value={draft.max_tokens}
          onChange={(event) => update({ max_tokens: event.target.value })}
        />
      </label>
      <label>
        <span>Context window tokens</span>
        <input
          type="number"
          min="1"
          step="1"
          value={draft.context_window_tokens}
          onChange={(event) => update({ context_window_tokens: event.target.value })}
        />
      </label>
    </>
  );
}

export function ModelPresetsDialog({ modelPresets, onClose, onChanged }: ModelPresetsDialogProps) {
  // null selects the pinned base defaults entry: the agents.defaults fields (agents.defaults.modelPreset
  // is deliberately not exposed; soulboard ignores it).
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("view");
  const [defaults, setDefaults] = useState<ModelPresetConfig | null>(null);
  const [draft, setDraft] = useState<ModelPresetDraft>(getEmptyModelPresetDraft());
  const [createName, setCreateName] = useState("");
  const [pending, setPending] = useState(false);

  const selected = modelPresets.find((preset) => preset.name === selectedName) ?? null;
  const showingBase = selectedName === null;

  useEffect(() => {
    void loadDefaults().catch(notifyError);
  }, []);

  useEffect(() => {
    if (mode !== "view") {
      return;
    }
    if (showingBase && defaults) {
      setDraft(modelPresetConfigToDraft(defaults));
    } else if (selected) {
      setDraft(modelPresetConfigToDraft(selected.config));
    }
  }, [selected, showingBase, defaults, mode]);

  async function loadDefaults() {
    setDefaults(await api<ModelPresetConfig>("/api/model-defaults"));
  }

  async function reloadAll() {
    await Promise.all([onChanged(), loadDefaults()]);
  }

  async function run(work: () => Promise<void>) {
    setPending(true);
    try {
      await work();
    } catch (cause) {
      notifyError(cause);
    } finally {
      setPending(false);
    }
  }

  const create = () =>
    run(async () => {
      const name = createName.trim();
      if (!name) {
        throw new Error("Model preset name is required");
      }
      await api("/api/model-presets", {
        method: "POST",
        body: JSON.stringify({ name, config: draftToModelPresetPayload(draft) }),
      });
      await reloadAll();
      setSelectedName(name);
      setCreateName("");
      setMode("view");
    });

  const save = () =>
    run(async () => {
      if (showingBase) {
        await api("/api/model-defaults", {
          method: "PUT",
          body: JSON.stringify(draftToModelPresetPayload(draft)),
        });
      } else {
        await api(`/api/model-presets/${encodeURIComponent(selectedName)}`, {
          method: "PATCH",
          body: JSON.stringify({ config: draftToModelPresetPayload(draft) }),
        });
      }
      await reloadAll();
      setMode("view");
    });

  const remove = () =>
    run(async () => {
      if (!window.confirm(`Delete model preset ${selectedName}?`)) {
        return;
      }
      await api<void>(`/api/model-presets/${encodeURIComponent(selectedName ?? "")}`, { method: "DELETE" });
      await reloadAll();
      setSelectedName(null);
      setMode("view");
    });

  const startCreate = () => {
    setCreateName("");
    setDraft(getEmptyModelPresetDraft());
    setMode("create");
  };

  return (
    <div className="modal-backdrop">
      <section
        className="registry-modal registry-modal-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="model-presets-title"
      >
        <div className="registry-modal-head">
          <button type="button" className="ghost" onClick={onClose} disabled={pending}>
            Close
          </button>
          <div>
            <h2 id="model-presets-title">Model presets</h2>
            <p className="muted">{modelPresets.length} presets</p>
          </div>
          <div className="registry-modal-actions">
            <button
              type="button"
              className="ghost"
              onClick={() =>
                void run(async () => {
                  await reloadAll();
                  toast.success("Model presets reloaded");
                })
              }
              disabled={pending}
            >
              Reload
            </button>
          </div>
        </div>
        <div className="registry-modal-body">
          <div className="mcp-layout">
            <div className="mcp-list">
              <button
                className={`session-card ${mode !== "create" && showingBase ? "active" : ""}`}
                onClick={() => {
                  setSelectedName(null);
                  setMode("view");
                }}
              >
                <strong>Base defaults</strong>
                <span>agents.defaults fields</span>
                <code>{defaults?.model ?? ""}</code>
              </button>
              {modelPresets.map((preset) => (
                <button
                  key={preset.name}
                  className={`session-card ${mode !== "create" && selectedName === preset.name ? "active" : ""}`}
                  onClick={() => {
                    setSelectedName(preset.name);
                    setMode("view");
                  }}
                >
                  <strong>{preset.name}</strong>
                  <span>{preset.config.label || preset.config.provider}</span>
                  <code>{preset.config.model}</code>
                </button>
              ))}
              {!modelPresets.length ? <p className="muted">No named presets in the base nanobot config.</p> : null}
              <div className="create-box">
                <h3>Create model preset</h3>
                <button className="ghost" onClick={startCreate} disabled={pending}>
                  New model preset
                </button>
              </div>
            </div>

            {mode === "create" ? (
              <div className="mcp-editor">
                <div className="panel-head">
                  <h3>Create preset</h3>
                  <code>{createName || "new preset"}</code>
                </div>
                <div className="field-grid">
                  <label>
                    <span>Name</span>
                    <input value={createName} onChange={(event) => setCreateName(event.target.value)} placeholder="deep" />
                  </label>
                  <PresetFields draft={draft} setDraft={setDraft} />
                </div>
                <div className="action-row">
                  <button
                    className="ghost"
                    onClick={() => setMode("view")}
                    disabled={pending}
                  >
                    Cancel
                  </button>
                  <button onClick={() => void create()} disabled={pending}>
                    Create model preset
                  </button>
                </div>
              </div>
            ) : showingBase ? (
              <div className="mcp-editor">
                <div className="panel-head">
                  <h3>{mode === "edit" ? "Edit base defaults" : "Base defaults"}</h3>
                  <code>agents.defaults</code>
                </div>
                <p className="muted">Used by souls that don't pick a preset.</p>
                {mode === "edit" ? (
                  <div className="field-grid">
                    <PresetFields draft={draft} setDraft={setDraft} showLabel={false} />
                  </div>
                ) : defaults ? (
                  <div className="override-grid">
                    <article className="override-card">
                      <span>Model</span>
                      <strong>{defaults.model}</strong>
                    </article>
                    <article className="override-card">
                      <span>Provider</span>
                      <strong>{defaults.provider}</strong>
                    </article>
                    <article className="override-card">
                      <span>Reasoning effort</span>
                      <strong>{defaults.reasoningEffort || "provider default"}</strong>
                    </article>
                    <article className="override-card">
                      <span>Temperature</span>
                      <strong>{String(defaults.temperature)}</strong>
                    </article>
                    <article className="override-card">
                      <span>Max tokens</span>
                      <strong>{String(defaults.maxTokens)}</strong>
                    </article>
                    <article className="override-card">
                      <span>Context window tokens</span>
                      <strong>{String(defaults.contextWindowTokens)}</strong>
                    </article>
                  </div>
                ) : null}
                <div className="action-row">
                  {mode === "edit" ? (
                    <>
                      <button className="ghost" onClick={() => setMode("view")} disabled={pending}>
                        Cancel
                      </button>
                      <button onClick={() => void save()} disabled={pending}>
                        Save base defaults
                      </button>
                    </>
                  ) : (
                    <button className="ghost" onClick={() => setMode("edit")} disabled={pending || !defaults}>
                      Edit
                    </button>
                  )}
                </div>
              </div>
            ) : selected ? (
              <div className="mcp-editor">
                <div className="panel-head">
                  <h3>{mode === "edit" ? "Edit preset" : "Preset"}</h3>
                  <code>{selected.name}</code>
                </div>
                {mode === "edit" ? (
                  <div className="field-grid">
                    <PresetFields draft={draft} setDraft={setDraft} />
                  </div>
                ) : (
                  <div className="override-grid">
                    <article className="override-card">
                      <span>Label</span>
                      <strong>{selected.config.label || "n/a"}</strong>
                    </article>
                    <article className="override-card">
                      <span>Model</span>
                      <strong>{selected.config.model}</strong>
                    </article>
                    <article className="override-card">
                      <span>Provider</span>
                      <strong>{selected.config.provider}</strong>
                    </article>
                    <article className="override-card">
                      <span>Reasoning effort</span>
                      <strong>{selected.config.reasoningEffort || "provider default"}</strong>
                    </article>
                    <article className="override-card">
                      <span>Temperature</span>
                      <strong>{String(selected.config.temperature)}</strong>
                    </article>
                    <article className="override-card">
                      <span>Max tokens</span>
                      <strong>{String(selected.config.maxTokens)}</strong>
                    </article>
                    <article className="override-card">
                      <span>Context window tokens</span>
                      <strong>{String(selected.config.contextWindowTokens)}</strong>
                    </article>
                  </div>
                )}
                <div className="action-row">
                  {mode === "edit" ? (
                    <>
                      <button
                        className="ghost"
                        onClick={() => {
                          setDraft(modelPresetConfigToDraft(selected.config));
                          setMode("view");
                        }}
                        disabled={pending}
                      >
                        Cancel
                      </button>
                      <button onClick={() => void save()} disabled={pending}>
                        Save model preset
                      </button>
                    </>
                  ) : (
                    <button
                      className="ghost"
                      onClick={() => {
                        setDraft(modelPresetConfigToDraft(selected.config));
                        setMode("edit");
                      }}
                      disabled={pending}
                    >
                      Edit
                    </button>
                  )}
                  <button className="danger" onClick={() => void remove()} disabled={pending}>
                    Delete
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </section>
    </div>
  );
}
