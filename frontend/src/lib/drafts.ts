import {
  SOUL_PROMPT_FILE_NAMES,
  type DraftOverrides,
  type MCPServerConfig,
  type MCPServerDraft,
  type ModelPresetConfig,
  type ModelPresetDraft,
  type NanobotTool,
  type SoulOverrides,
  type SoulPromptDraft,
  type SoulPromptFile,
  type SoulPromptFileName,
  type ToolPolicyState,
} from "../types";

function splitCsv(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function joinLines(values: string[]): string {
  return values.join("\n");
}

function splitLines(value: string): string[] {
  return value
    .split("\n")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function getEmptyPromptDraft(): SoulPromptDraft {
  return {
    "AGENTS.md": "",
    "SOUL.md": "",
    "USER.md": "",
    "TOOLS.md": "",
    "SYSTEM.md": "",
  };
}

export function getEmptyPromptSelection(): Record<SoulPromptFileName, boolean> {
  return {
    "AGENTS.md": false,
    "SOUL.md": false,
    "USER.md": false,
    "TOOLS.md": false,
    "SYSTEM.md": false,
  };
}

export function getEmptyDraftOverrides(): DraftOverrides {
  return {
    description: "",
    model: "",
    provider: "",
    model_preset: "",
    reasoning_effort: "",
    temperature: "",
    max_tokens: "",
    context_window_tokens: "",
    max_tool_iterations: "",
    timezone: "",
    include_timestamps: true,
    include_runtime_context: true,
    include_bundled_skills: false,
    channels: "",
    mcp_servers: [],
    mcp_http_headers: {},
    enabled_tools: [],
    disabled_tools: [],
    autostart: false,
    groups: [],
  };
}

export function getEmptyMcpDraft(): MCPServerDraft {
  return {
    type: "stdio",
    command: "",
    args: "",
    env: "{}",
    url: "",
    headers: "{}",
    tool_timeout: "30",
    use_enabled_tools: false,
    enabled_tools: "",
  };
}

export function overridesToDraft(overrides: SoulOverrides): DraftOverrides {
  return {
    description: overrides.description ?? "",
    model: overrides.model ?? "",
    provider: overrides.provider ?? "",
    model_preset: overrides.model_preset ?? "",
    reasoning_effort: overrides.reasoning_effort ?? "",
    temperature: overrides.temperature == null ? "" : String(overrides.temperature),
    max_tokens: overrides.max_tokens == null ? "" : String(overrides.max_tokens),
    context_window_tokens: overrides.context_window_tokens == null ? "" : String(overrides.context_window_tokens),
    max_tool_iterations: overrides.max_tool_iterations == null ? "" : String(overrides.max_tool_iterations),
    timezone: overrides.timezone ?? "",
    include_timestamps: overrides.include_timestamps ?? true,
    include_runtime_context: overrides.include_runtime_context ?? true,
    include_bundled_skills: overrides.include_bundled_skills ?? false,
    channels: overrides.channels.join(", "),
    mcp_servers: [...overrides.mcp_servers],
    mcp_http_headers: Object.fromEntries(
      Object.entries(overrides.mcp_http_headers ?? {}).map(([name, headers]) => [
        name,
        JSON.stringify(headers, null, 2),
      ]),
    ),
    enabled_tools: [...(overrides.enabled_tools ?? [])],
    disabled_tools: [...(overrides.disabled_tools ?? [])],
    autostart: overrides.autostart,
    groups: [...(overrides.groups ?? [])],
  };
}

function normalizeSoulMcpHeaderDraft(
  selectedServers: string[],
  headerDraft: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    selectedServers
      .filter((name) => Object.prototype.hasOwnProperty.call(headerDraft, name))
      .map((name) => [name, headerDraft[name] ?? "{}"]),
  );
}

export function updateSoulMcpSelection(
  draft: DraftOverrides,
  serverName: string,
  checked: boolean,
): DraftOverrides {
  const nextServers = checked
    ? draft.mcp_servers.includes(serverName)
      ? draft.mcp_servers
      : [...draft.mcp_servers, serverName]
    : draft.mcp_servers.filter((name) => name !== serverName);
  const nextHeaders = checked
    ? { ...draft.mcp_http_headers, [serverName]: draft.mcp_http_headers[serverName] ?? "{}" }
    : normalizeSoulMcpHeaderDraft(nextServers, draft.mcp_http_headers);
  return {
    ...draft,
    mcp_servers: nextServers,
    mcp_http_headers: nextHeaders,
  };
}

export function getToolChoices(
  tools: NanobotTool[],
  ...toolNameLists: string[][]
): NanobotTool[] {
  const known = new Set(tools.map((tool) => tool.name));
  const extraNames = Array.from(new Set(toolNameLists.flat()));
  return [
    ...tools,
    ...extraNames
      .filter((name) => name && !known.has(name))
      .map((name) => ({ name, description: "" })),
  ].sort((left, right) => left.name.localeCompare(right.name));
}

export function getToolPolicyState(
  enabledTools: string[],
  disabledTools: string[],
  toolName: string,
): ToolPolicyState {
  if (disabledTools.includes(toolName)) {
    return "disabled";
  }
  return enabledTools.includes(toolName) ? "enabled" : "inherit";
}

export function updateToolNameList(
  values: string[],
  toolName: string,
  included: boolean,
): string[] {
  if (included) {
    return values.includes(toolName) ? values : [...values, toolName];
  }
  return values.filter((name) => name !== toolName);
}

export function updateDraftToolPolicy(
  draft: DraftOverrides,
  toolName: string,
  state: ToolPolicyState,
): DraftOverrides {
  const enabledTools = draft.enabled_tools.filter((name) => name !== toolName);
  const disabledTools = draft.disabled_tools.filter((name) => name !== toolName);
  return {
    ...draft,
    enabled_tools: state === "enabled" ? [...enabledTools, toolName] : enabledTools,
    disabled_tools: state === "disabled" ? [...disabledTools, toolName] : disabledTools,
  };
}

function parsePositiveInteger(label: string, value: string): number | null {
  if (!value.trim()) {
    return null;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`${label} must be a positive integer`);
  }
  return parsed;
}

export const REASONING_EFFORT_CHOICES = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "adaptive"] as const;

export function getEmptyModelPresetDraft(): ModelPresetDraft {
  return {
    label: "",
    model: "",
    provider: "auto",
    max_tokens: "8192",
    context_window_tokens: "65536",
    temperature: "0.1",
    reasoning_effort: "",
  };
}

export function modelPresetConfigToDraft(config: ModelPresetConfig): ModelPresetDraft {
  return {
    label: config.label ?? "",
    model: config.model,
    provider: config.provider,
    max_tokens: String(config.maxTokens),
    context_window_tokens: String(config.contextWindowTokens),
    temperature: String(config.temperature),
    reasoning_effort: config.reasoningEffort ?? "",
  };
}

export function draftToModelPresetPayload(draft: ModelPresetDraft): Record<string, unknown> {
  const model = draft.model.trim();
  if (!model) {
    throw new Error("Model is required");
  }
  const temperature = Number(draft.temperature);
  if (!draft.temperature.trim() || !Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
    throw new Error("Temperature must be a number between 0 and 2");
  }
  const maxTokens = parsePositiveInteger("Max tokens", draft.max_tokens);
  const contextWindowTokens = parsePositiveInteger("Context window tokens", draft.context_window_tokens);
  if (maxTokens === null || contextWindowTokens === null) {
    throw new Error("Max tokens and context window tokens are required");
  }
  return {
    label: draft.label.trim() || null,
    model,
    provider: draft.provider.trim() || "auto",
    maxTokens,
    contextWindowTokens,
    temperature,
    reasoningEffort: draft.reasoning_effort.trim() || null,
  };
}

export function draftToOverrides(draft: DraftOverrides): SoulOverrides {
  const maxToolIterations = draft.max_tool_iterations.trim()
    ? Number(draft.max_tool_iterations)
    : null;
  if (maxToolIterations !== null && (!Number.isInteger(maxToolIterations) || maxToolIterations < 1)) {
    throw new Error("Max tool iterations must be a positive integer");
  }
  const temperature = draft.temperature.trim() ? Number(draft.temperature) : null;
  if (temperature !== null && (!Number.isFinite(temperature) || temperature < 0 || temperature > 2)) {
    throw new Error("Temperature must be a number between 0 and 2");
  }
  const maxTokens = parsePositiveInteger("Max tokens", draft.max_tokens);
  const contextWindowTokens = parsePositiveInteger("Context window tokens", draft.context_window_tokens);
  const mcpHttpHeaders = Object.fromEntries(
    Object.entries(normalizeSoulMcpHeaderDraft(draft.mcp_servers, draft.mcp_http_headers)).map(
      ([name, rawHeaders]) => [name, parseRecordInput(`mcp_http_headers.${name}`, rawHeaders)],
    ),
  );
  return {
    description: draft.description,
    model: draft.model || null,
    provider: draft.provider || null,
    model_preset: draft.model_preset.trim() || null,
    reasoning_effort: draft.reasoning_effort.trim() || null,
    temperature,
    max_tokens: maxTokens,
    context_window_tokens: contextWindowTokens,
    max_tool_iterations: maxToolIterations,
    timezone: draft.timezone.trim() || null,
    include_timestamps: draft.include_timestamps,
    include_runtime_context: draft.include_runtime_context,
    include_bundled_skills: draft.include_bundled_skills,
    channels: splitCsv(draft.channels),
    mcp_servers: [...draft.mcp_servers],
    mcp_http_headers: mcpHttpHeaders,
    enabled_tools: [...draft.enabled_tools],
    disabled_tools: [...draft.disabled_tools],
    autostart: draft.autostart,
    groups: [...draft.groups],
  };
}

export function mcpConfigToDraft(config: MCPServerConfig): MCPServerDraft {
  return {
    type: config.type ?? "stdio",
    command: config.command,
    args: joinLines(config.args),
    env: JSON.stringify(config.env, null, 2),
    url: config.url,
    headers: JSON.stringify(config.headers, null, 2),
    tool_timeout: String(config.toolTimeout),
    use_enabled_tools: !(config.enabledTools.length === 1 && config.enabledTools[0] === "*"),
    enabled_tools:
      config.enabledTools.length === 1 && config.enabledTools[0] === "*"
        ? ""
        : joinLines(config.enabledTools),
  };
}

function parseRecordInput(label: string, value: string): Record<string, string> {
  if (!value.trim()) {
    return {};
  }
  const parsed = JSON.parse(value) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON object`);
  }
  const entries = Object.entries(parsed);
  for (const [key, item] of entries) {
    if (typeof item !== "string") {
      throw new Error(`${label}.${key} must be a string`);
    }
  }
  return Object.fromEntries(entries);
}

function draftToMcpConfig(draft: MCPServerDraft): MCPServerConfig {
  const toolTimeout = Number(draft.tool_timeout);
  if (!Number.isFinite(toolTimeout) || toolTimeout <= 0) {
    throw new Error("Tool timeout must be a positive number");
  }
  const type = draft.type.trim();
  if (type !== "stdio" && type !== "sse" && type !== "streamableHttp") {
    throw new Error("Type must be stdio, sse, or streamableHttp");
  }
  const command = draft.command.trim();
  const url = draft.url.trim();
  if (type === "stdio" && !command) {
    throw new Error("Command is required for stdio MCP servers");
  }
  if ((type === "sse" || type === "streamableHttp") && !url) {
    throw new Error("URL is required for HTTP MCP servers");
  }
  return {
    type: type as MCPServerConfig["type"],
    command: type === "stdio" ? command : "",
    args: type === "stdio" ? splitLines(draft.args) : [],
    env: parseRecordInput("env", draft.env),
    url: type === "stdio" ? "" : url,
    headers: type === "stdio" ? {} : parseRecordInput("headers", draft.headers),
    toolTimeout: toolTimeout,
    enabledTools: draft.use_enabled_tools ? splitLines(draft.enabled_tools) : ["*"],
  };
}

export function draftToMcpPayload(draft: MCPServerDraft): Record<string, unknown> {
  const config = draftToMcpConfig(draft);
  const payload: Record<string, unknown> = {
    type: config.type,
    command: config.command,
    args: config.args,
    env: config.env,
    url: config.url,
    headers: config.headers,
    toolTimeout: config.toolTimeout,
  };
  if (draft.use_enabled_tools) {
    payload.enabledTools = config.enabledTools;
  }
  return payload;
}

export function promptFilesToDraft(files: SoulPromptFile[]): SoulPromptDraft {
  const draft = getEmptyPromptDraft();
  for (const file of files) {
    if (SOUL_PROMPT_FILE_NAMES.some((name) => name === file.name)) {
      draft[file.name as SoulPromptFileName] = file.content;
    }
  }
  return draft;
}

export function promptFilesToSelection(): Record<SoulPromptFileName, boolean> {
  return getEmptyPromptSelection();
}
