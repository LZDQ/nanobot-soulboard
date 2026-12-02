import type { Dispatch, SetStateAction } from "react";

import type { DraftOverrides, ModelPreset } from "../types";
import { ReasoningEffortField } from "./ReasoningEffortField";

type SoulModelFieldsProps = {
  draft: DraftOverrides;
  setDraft: Dispatch<SetStateAction<DraftOverrides>>;
  modelPresets: ModelPreset[];
};

/** Per-soul model preset plus the model-level overrides layered on top of it. Renders grid cells. */
export function SoulModelFields({ draft, setDraft, modelPresets }: SoulModelFieldsProps) {
  const preset = modelPresets.find((item) => item.name === draft.model_preset)?.config ?? null;
  // A stored value that no longer matches a listed preset (the preset was deleted).
  const unlistedPreset =
    draft.model_preset !== "" && !modelPresets.some((item) => item.name === draft.model_preset);
  const inheritHint = preset ? `from preset ${draft.model_preset}` : "inherits from base config";
  const hintOr = (value: string | number | null | undefined) =>
    preset && value != null && value !== "" ? `${value} (from preset)` : inheritHint;
  const update = (patch: Partial<DraftOverrides>) => setDraft((current) => ({ ...current, ...patch }));

  return (
    <>
      {/* No "default" choice on purpose: presets are one-jump pointers to named entries, and the
          agents.defaults fields are what "Inherit" means. The backend ignores agents.defaults.modelPreset. */}
      <label>
        <span>Model preset</span>
        <select
          value={draft.model_preset}
          onChange={(event) =>
            update({
              model_preset: event.target.value,
              model: "",
              provider: "",
              reasoning_effort: "",
              temperature: "",
              max_tokens: "",
              context_window_tokens: "",
            })
          }
        >
          <option value="">Inherit base config</option>
          {unlistedPreset ? <option value={draft.model_preset}>{draft.model_preset} (missing)</option> : null}
          {modelPresets.map((item) => (
            <option key={item.name} value={item.name}>
              {item.config.label ? `${item.name} — ${item.config.label}` : item.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>Model</span>
        <input
          value={draft.model}
          onChange={(event) => update({ model: event.target.value })}
          placeholder={hintOr(preset?.model)}
        />
      </label>
      <label>
        <span>Provider</span>
        <input
          value={draft.provider}
          onChange={(event) => update({ provider: event.target.value })}
          placeholder={hintOr(preset?.provider)}
        />
      </label>
      <ReasoningEffortField
        value={draft.reasoning_effort}
        onChange={(value) => update({ reasoning_effort: value })}
        inheritLabel={preset?.reasoningEffort ? `Inherit (${preset.reasoningEffort})` : "Inherit"}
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
          placeholder={hintOr(preset?.temperature)}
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
          placeholder={hintOr(preset?.maxTokens)}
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
          placeholder={hintOr(preset?.contextWindowTokens)}
        />
      </label>
    </>
  );
}
