import { useState } from "react";

import { REASONING_EFFORT_CHOICES } from "../lib/drafts";

const CUSTOM_CHOICE = "__custom__";

type ReasoningEffortFieldProps = {
  value: string;
  onChange: (value: string) => void;
  inheritLabel: string;
};

/** Hardcoded effort choices plus a free-form custom string, since upstream leaves the value open. */
export function ReasoningEffortField({ value, onChange, inheritLabel }: ReasoningEffortFieldProps) {
  const [customMode, setCustomMode] = useState(false);
  const isKnown = value === "" || (REASONING_EFFORT_CHOICES as readonly string[]).includes(value);
  const showCustom = customMode || !isKnown;

  return (
    <label>
      <span>Reasoning effort</span>
      <div className={`effort-inputs ${showCustom ? "custom" : ""}`}>
        <select
          value={showCustom ? CUSTOM_CHOICE : value}
          onChange={(event) => {
            if (event.target.value === CUSTOM_CHOICE) {
              setCustomMode(true);
              return;
            }
            setCustomMode(false);
            onChange(event.target.value);
          }}
        >
          <option value="">{inheritLabel}</option>
          {REASONING_EFFORT_CHOICES.map((choice) => (
            <option key={choice} value={choice}>
              {choice}
            </option>
          ))}
          <option value={CUSTOM_CHOICE}>Custom…</option>
        </select>
        {showCustom ? (
          <input
            aria-label="Custom reasoning effort"
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder="custom value, e.g. max"
          />
        ) : null}
      </div>
    </label>
  );
}
