import type { ToolPolicyState } from "../types";

type ToolPolicyTileProps = {
  name: string;
  description: string;
  state: ToolPolicyState;
  globallyDisabled: boolean;
  onChange: (state: ToolPolicyState) => void;
};

export function ToolPolicyTile({ name, description, state, globallyDisabled, onChange }: ToolPolicyTileProps) {
  const effectiveOn = state === "enabled" || (state === "inherit" && !globallyDisabled);
  return (
    <label className={`check-tile tool-check-tile ${effectiveOn ? "tool-on" : "tool-off"}`}>
      <span className="tool-choice-body">
        <strong>{name}</strong>
        {description ? <small title={description}>{description}</small> : null}
      </span>
      <select
        value={state}
        title="Inherit follows the global tool setting; Enabled and Disabled override it for this soul."
        onChange={(event) => onChange(event.target.value as ToolPolicyState)}>
        <option value="inherit">Inherit</option>
        <option value="enabled">Enabled</option>
        <option value="disabled">Disabled</option>
      </select>
    </label>
  );
}
