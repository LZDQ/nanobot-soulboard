import {
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { Toaster, toast } from "sonner";

import { CreateSoulDialog } from "./components/CreateSoulDialog";
import { CloneSoulPage } from "./components/CloneSoulPage";
import { SoulModelFields } from "./components/SoulModelFields";
import { ToolPolicyTile } from "./components/ToolPolicyTile";
import { ForkSessionDialog } from "./components/ForkSessionDialog";
import { GroupListEditor } from "./components/GroupListEditor";
import { MarkdownMessage } from "./components/MarkdownMessage";
import { StreamingTools } from "./components/StreamingTools";
import { ToolCallsDetails } from "./components/ToolCallsDetails";
import { ToolResultDetails } from "./components/ToolResultDetails";
import { CronJobRegistryDialog } from "./components/registries/CronJobRegistryDialog";
import { McpServersDialog } from "./components/registries/McpServersDialog";
import { ModelPresetsDialog } from "./components/registries/ModelPresetsDialog";
import { SkillPoolsDialog } from "./components/registries/SkillPoolsDialog";
import { api, getWsBase } from "./lib/api";
import { chatTranscriptReducer, emptyChatTranscript } from "./lib/chatTranscript";
import { copyToClipboard } from "./lib/clipboard";
import {
  draftToMcpPayload,
  draftToOverrides,
  getEmptyDraftOverrides,
  getEmptyMcpDraft,
  getEmptyPromptDraft,
  getEmptyPromptSelection,
  getToolChoices,
  getToolPolicyState,
  mcpConfigToDraft,
  overridesToDraft,
  promptFilesToDraft,
  promptFilesToSelection,
  updateDraftToolPolicy,
  updateSoulMcpSelection,
  updateToolNameList,
} from "./lib/drafts";
import { getErrorMessage, notifyError } from "./lib/errors";
import {
  formatCronSchedule,
  formatDate,
  formatMessageTime,
  formatSkillTextStats,
  formatTimestampMs,
  getMessageReasoning,
  renderContent,
  renderEnabledList,
  renderHeaderOverrideSummary,
  renderOverrideValue,
  renderToolList,
} from "./lib/format";
import {
  describeFork,
  forkPointPreview,
  readSessionFork,
  suggestForkKey,
  validateSessionKey,
} from "./lib/sessionForks";
import { getFocusFromUrl, getFocusHref, navigateToFocus, syncFocusToUrl } from "./lib/urlFocus";
import {
  DEFAULT_CHAT_CHANNEL,
  DEFAULT_CHAT_ID,
  EMPTY_CRON_CREATE_DRAFT,
  SOUL_PROMPT_FILE_NAMES,
  type CreateSoulSkillDraft,
  type CronJob,
  type CronJobCreateDraft,
  type CronJobEditDraft,
  type CronJobRegistryEntry,
  type CronJobRegistryEntryDraft,
  type CronJobRegistryResponse,
  type DisabledToolsResponse,
  type DraftOverrides,
  type MCPServer,
  type MCPServerDraft,
  type ModelPreset,
  type NanobotTool,
  type SessionDetail,
  type SessionListResponse,
  type SessionSummary,
  type SkillPool,
  type SkillRegistryResponse,
  type Soul,
  type SoulPromptDraft,
  type SoulPromptFile,
  type SoulPromptFileName,
  type SoulPromptFilesResponse,
  type SoulSkill,
  type StreamMessage,
} from "./types";

type FloatingButtonPosition = {
  x: number;
  y: number;
};

const CHAT_INPUT_MAX_HEIGHT_PX = 200;
type SessionMetadata = Omit<SessionDetail, "messages">;

/** A fork the user has composed but not yet created. */
type ForkDraft = {
  sourceKey: string;
  /** Prefix length to copy: the branch ends on the reply it was taken from. */
  messageCount: number;
  totalCount: number;
  cutPoint: string;
  targetKey: string;
};

function sessionMetadata(detail: SessionDetail): SessionMetadata {
  return {
    created_at: detail.created_at,
    updated_at: detail.updated_at,
    metadata: detail.metadata,
    last_consolidated: detail.last_consolidated,
    history_start: detail.history_start,
    history_end: detail.history_end,
    total_messages: detail.total_messages,
  };
}

type FloatingButtonDrag = {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startPosition: FloatingButtonPosition;
  position: FloatingButtonPosition;
  moved: boolean;
};

const CONVERSATION_TOP_BUTTON_POSITION_KEY = "nanobot-soulboard:conversation-top-button-position";

export default function App() {
  const initialFocusRef = useRef(getFocusFromUrl());

  const [souls, setSouls] = useState<Soul[]>([]);
  const [selectedSoulId, setSelectedSoulId] = useState<string>(initialFocusRef.current.soulId);
  const [activeSubPath, setActiveSubPath] = useState<string>(initialFocusRef.current.subPath);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [mcpServers, setMcpServers] = useState<MCPServer[]>([]);
  const [modelPresets, setModelPresets] = useState<ModelPreset[]>([]);
  const [nanobotTools, setNanobotTools] = useState<NanobotTool[]>([]);
  const [globalDisabledTools, setGlobalDisabledTools] = useState<string[]>([]);
  const [globalDisabledToolsDraft, setGlobalDisabledToolsDraft] = useState<string[]>([]);
  const [enabledChannels, setEnabledChannels] = useState<string[]>([]);
  const [skillPools, setSkillPools] = useState<SkillPool[]>([]);
  const [cronJobRegistry, setCronJobRegistry] = useState<CronJobRegistryEntry[]>([]);
  const [promptFiles, setPromptFiles] = useState<SoulPromptFile[]>([]);
  const [cronJobs, setCronJobs] = useState<CronJob[] | null>(null);
  const [selectedMcpServerName, setSelectedMcpServerName] = useState<string>("");
  const [createMcpServerName, setCreateMcpServerName] = useState("");
  const [createSessionKey, setCreateSessionKey] = useState("");
  const [newSkillRegistryPath, setNewSkillRegistryPath] = useState("");
  const [sessionDetail, setSessionDetail] = useState<SessionMetadata | null>(null);
  const [sessionKey, setSessionKey] = useState<string | null>(initialFocusRef.current.sessionKey);
  const [olderMessagesPending, setOlderMessagesPending] = useState(false);
  const [forkDraft, setForkDraft] = useState<ForkDraft | null>(null);
  const [forkError, setForkError] = useState("");
  const [socketEpoch, setSocketEpoch] = useState(0);
  const [chatInput, setChatInput] = useState("");
  const [transcript, dispatchTranscript] = useReducer(chatTranscriptReducer, emptyChatTranscript);
  const [isChatPinnedToBottom, setIsChatPinnedToBottom] = useState(true);
  const [pending, setPending] = useState<string>("");
  const [soulError, setSoulError] = useState<string>("");
  const [createSoulId, setCreateSoulId] = useState("");
  const [draft, setDraft] = useState<DraftOverrides>(getEmptyDraftOverrides());
  const [createSoulDraft, setCreateSoulDraft] = useState<DraftOverrides>(getEmptyDraftOverrides());
  const [mcpDraft, setMcpDraft] = useState<MCPServerDraft>(getEmptyMcpDraft());
  const [createMcpDraft, setCreateMcpDraft] = useState<MCPServerDraft>(getEmptyMcpDraft());
  const [promptDraft, setPromptDraft] = useState<SoulPromptDraft>(getEmptyPromptDraft());
  const [promptSelection, setPromptSelection] = useState<Record<SoulPromptFileName, boolean>>(getEmptyPromptSelection());
  const [isEditingSoul, setIsEditingSoul] = useState(false);
  const [isEditingSkillRegistry, setIsEditingSkillRegistry] = useState(false);
  const [isEditingCronJobRegistry, setIsEditingCronJobRegistry] = useState(false);
  const [cronJobRegistryDraft, setCronJobRegistryDraft] = useState<CronJobRegistryEntryDraft>({
    name: "", label: "", cron_expr: "", every_seconds: "", tz: Intl.DateTimeFormat().resolvedOptions().timeZone, message: "",
    origin_channel: "", origin_chat_id: "", session_key: "", recurring_session_key_format: "",
  });
  const [addCronJobRegistrySelection, setAddCronJobRegistrySelection] = useState("");
  const [createSoulCronJobNames, setCreateSoulCronJobNames] = useState<string[]>([]);
  const [createSoulSkillDrafts, setCreateSoulSkillDrafts] = useState<Record<string, CreateSoulSkillDraft>>({});
  const [addSkillSelection, setAddSkillSelection] = useState("");
  const [addSkillMode, setAddSkillMode] = useState<"symlink" | "copy">("symlink");
  const [addSkillTargetName, setAddSkillTargetName] = useState("");
  const [isEditingPromptFiles, setIsEditingPromptFiles] = useState(false);
  const [isCreatingSoul, setIsCreatingSoul] = useState(false);
  const [showOnlySelectedSessionCronJobs, setShowOnlySelectedSessionCronJobs] = useState(true);
  const [editingCronJobId, setEditingCronJobId] = useState<string | null>(null);
  const [cronJobEditDraft, setCronJobEditDraft] = useState<CronJobEditDraft>({
    name: "", enabled: true, message: "", origin_channel: "", origin_chat_id: "", session_key: "",
    recurring_session_key_format: "", delete_after_run: false, schedule_kind: "cron", every_seconds: "", cron_expr: "", tz: "",
  });
  const [isCreatingCronJob, setIsCreatingCronJob] = useState(false);
  const [cronJobCreateDraft, setCronJobCreateDraft] = useState<CronJobCreateDraft>(EMPTY_CRON_CREATE_DRAFT);
  const [mcpMode, setMcpMode] = useState<"view" | "edit" | "create">("view");
  const [activeRegistryDialog, setActiveRegistryDialog] = useState<"skills" | "cron" | "mcp" | "models" | "tools" | null>(null);
  const [isEditingDisabledTools, setIsEditingDisabledTools] = useState(false);
  const [activeSoulDialog, setActiveSoulDialog] = useState<"configs" | "skills" | "cron" | "prompts" | null>(null);
  const [socketState, setSocketState] = useState<"closed" | "connecting" | "open">("closed");
  const [soulGroupFilter, setSoulGroupFilter] = useState<string>("");
  const [sessionsPage, setSessionsPage] = useState<number>(0);
  const [sessionsPerPage, setSessionsPerPage] = useState<number>(5);
  const [sessionSortOrder, setSessionSortOrder] = useState<"desc" | "asc">("desc");
  const [sessionsTotal, setSessionsTotal] = useState<number>(0);
  const socketRef = useRef<WebSocket | null>(null);
  const conversationBoxRef = useRef<HTMLElement | null>(null);
  const conversationTopButtonRef = useRef<HTMLButtonElement | null>(null);
  const conversationTopButtonDragRef = useRef<FloatingButtonDrag | null>(null);
  const suppressConversationTopButtonClickRef = useRef(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const chatInputRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingUserMessageIdRef = useRef(0);
  const chatScrollFrameRef = useRef(0);
  const initializedRef = useRef(false);
  const [showConversationTopButton, setShowConversationTopButton] = useState(false);
  const [conversationTopButtonPosition, setConversationTopButtonPosition] = useState<FloatingButtonPosition | null>(null);
  const [isDraggingConversationTopButton, setIsDraggingConversationTopButton] = useState(false);

  const selectedSoul = useMemo(
    () => souls.find((soul) => soul.soul_id === selectedSoulId) ?? null,
    [souls, selectedSoulId],
  );
  const allSoulGroups = useMemo(() => {
    const seen = new Set<string>();
    for (const soul of souls) {
      for (const group of soul.overrides.groups ?? []) {
        if (group) seen.add(group);
      }
    }
    return Array.from(seen).sort((a, b) => a.localeCompare(b));
  }, [souls]);
  const visibleSouls = useMemo(() => {
    const filteredSouls = soulGroupFilter
      ? souls.filter((soul) => (soul.overrides.groups ?? []).includes(soulGroupFilter))
      : souls;
    return [...filteredSouls].sort((left, right) => {
      if (left.running !== right.running) {
        return left.running ? -1 : 1;
      }
      return left.soul_id.localeCompare(right.soul_id);
    });
  }, [souls, soulGroupFilter]);
  const sessionsTotalPages = Math.max(1, Math.ceil(sessionsTotal / sessionsPerPage));
  const clampedSessionsPage = Math.min(sessionsPage, sessionsTotalPages - 1);
  const visibleCronJobs = useMemo(() => {
    if (!cronJobs) {
      return cronJobs;
    }
    if (!showOnlySelectedSessionCronJobs || !sessionKey) {
      return cronJobs;
    }
    return cronJobs.filter((job) => job.session_key === sessionKey);
  }, [cronJobs, sessionKey, showOnlySelectedSessionCronJobs]);
  const draftToolChoices = useMemo(
    () => getToolChoices(
      nanobotTools,
      globalDisabledTools,
      draft.enabled_tools,
      draft.disabled_tools,
    ),
    [nanobotTools, globalDisabledTools, draft.enabled_tools, draft.disabled_tools],
  );
  const globalToolChoices = useMemo(
    () => getToolChoices(nanobotTools, globalDisabledToolsDraft),
    [nanobotTools, globalDisabledToolsDraft],
  );

  async function refreshSouls(preferredSoulId?: string, reloadConfig = false): Promise<void> {
    let nextSouls: Soul[];
    try {
      nextSouls = reloadConfig
        ? await api<Soul[]>("/api/souls/refresh", { method: "POST" })
        : await api<Soul[]>("/api/souls");
    } catch {
      setSouls([]);
      setSelectedSoulId("");
      setSessions([]);
      setPromptFiles([]);
      setCronJobs(null);
      setPromptDraft(getEmptyPromptDraft());
      setPromptSelection(getEmptyPromptSelection());
      setSessionDetail(null);
      setSessionKey(null);
      dispatchTranscript({ type: "clear" });
      socketRef.current?.close();
      socketRef.current = null;
      setSocketState("closed");
      throw new Error("Cannot fetch soulboard");
    }
    setSouls(nextSouls);
    if (!nextSouls.length) {
      setSelectedSoulId("");
      setSessions([]);
      setPromptFiles([]);
      setCronJobs(null);
      setPromptDraft(getEmptyPromptDraft());
      setPromptSelection(getEmptyPromptSelection());
      setSessionDetail(null);
      setSessionKey(null);
      dispatchTranscript({ type: "clear" });
      setIsEditingSoul(false);
      setIsEditingPromptFiles(false);
      setIsCreatingSoul(false);
      return;
    }
    const nextSelected =
      preferredSoulId && nextSouls.some((soul) => soul.soul_id === preferredSoulId)
        ? preferredSoulId
        : selectedSoulId && nextSouls.some((soul) => soul.soul_id === selectedSoulId)
          ? selectedSoulId
          : "";
    setSelectedSoulId(nextSelected);
    const soul = nextSouls.find((item) => item.soul_id === nextSelected);
    if (soul) {
      setDraft(overridesToDraft(soul.overrides));
    }
  }

  async function refreshSkillRegistry(): Promise<void> {
    const response = await api<SkillRegistryResponse>("/api/skill-registry");
    setSkillPools(response.pools);
  }

  async function reloadSkillPools(): Promise<void> {
    await runAction("skill-registry-refresh", async () => {
      const response = await api<SkillRegistryResponse>("/api/skill-registry/refresh", {
        method: "POST",
      });
      setSkillPools(response.pools);
      toast.success("Skill pools reloaded");
    }).catch((cause) => {
      notifyError(cause);
    });
  }

  async function refreshCronJobRegistry(): Promise<void> {
    const response = await api<CronJobRegistryResponse>("/api/cron-job-registry");
    setCronJobRegistry(response.items);
  }

  async function refreshChannels(): Promise<void> {
    const response = await api<string[]>("/api/channels");
    setEnabledChannels(response);
    setCreateSoulDraft((current) => ({
      ...current,
      channels: current.channels
        .split(",")
        .map((channel) => channel.trim())
        .filter((channel) => response.includes(channel))
        .join(", "),
    }));
  }

  async function refreshNanobotTools(): Promise<void> {
    const response = await api<NanobotTool[]>("/api/nanobot-tools");
    setNanobotTools(response);
  }

  async function refreshDisabledTools(): Promise<void> {
    const response = await api<DisabledToolsResponse>("/api/nanobot-disabled-tools");
    setGlobalDisabledTools(response.disabled_tools);
    setGlobalDisabledToolsDraft(response.disabled_tools);
  }

  async function saveDisabledTools(disabledTools: string[]): Promise<void> {
    await runAction("disabled-tools", async () => {
      const response = await api<DisabledToolsResponse>("/api/nanobot-disabled-tools", {
        method: "PATCH",
        body: JSON.stringify({ disabled_tools: disabledTools }),
      });
      setGlobalDisabledTools(response.disabled_tools);
      setGlobalDisabledToolsDraft(response.disabled_tools);
      setIsEditingDisabledTools(false);
      toast.success("Disabled tools saved");
    }).catch((cause) => {
      notifyError(cause);
    });
  }

  async function saveCronJobRegistry(items: CronJobRegistryEntry[]) {
    await runAction("cron-job-registry", async () => {
      const response = await api<CronJobRegistryResponse>("/api/cron-job-registry", {
        method: "PATCH",
        body: JSON.stringify({ items }),
      });
      setCronJobRegistry(response.items);
      setIsEditingCronJobRegistry(false);
      setCronJobRegistryDraft({
        name: "", label: "", cron_expr: "", every_seconds: "", tz: Intl.DateTimeFormat().resolvedOptions().timeZone, message: "",
        origin_channel: "", origin_chat_id: "", session_key: "", recurring_session_key_format: "",
      });
      if (addCronJobRegistrySelection && !response.items.some((e) => e.name === addCronJobRegistrySelection)) {
        setAddCronJobRegistrySelection("");
      }
    }).catch((cause) => {
      notifyError(cause);
    });
  }

  async function addCronJobRegistryEntry() {
    const name = cronJobRegistryDraft.name.trim();
    if (!name) { notifyError("Entry name is required"); return; }
    if (!cronJobRegistryDraft.cron_expr.trim() && !cronJobRegistryDraft.every_seconds.trim()) {
      notifyError("Provide cron_expr or every_seconds");
      return;
    }
    const everySeconds = cronJobRegistryDraft.every_seconds.trim()
      ? parseInt(cronJobRegistryDraft.every_seconds.trim(), 10)
      : null;
    if (cronJobRegistryDraft.every_seconds.trim() && (isNaN(everySeconds!) || everySeconds! <= 0)) {
      notifyError("every_seconds must be a positive integer");
      return;
    }
    const entry: CronJobRegistryEntry = {
      name,
      label: cronJobRegistryDraft.label.trim() || null,
      cron_expr: cronJobRegistryDraft.cron_expr.trim() || null,
      every_seconds: everySeconds,
      tz: cronJobRegistryDraft.tz.trim() || null,
      message: cronJobRegistryDraft.message,
      origin_channel: cronJobRegistryDraft.origin_channel.trim() || null,
      origin_chat_id: cronJobRegistryDraft.origin_chat_id.trim() || null,
      origin_metadata: {},
      session_key: cronJobRegistryDraft.session_key.trim() || null,
      recurring_session_key_format: cronJobRegistryDraft.recurring_session_key_format.trim() || null,
    };
    await saveCronJobRegistry([...cronJobRegistry, entry]);
  }

  async function deleteCronJobRegistryEntry(name: string) {
    await saveCronJobRegistry(cronJobRegistry.filter((e) => e.name !== name));
  }

  async function moveCronJobRegistryEntry(name: string, direction: -1 | 1) {
    const idx = cronJobRegistry.findIndex((e) => e.name === name);
    if (idx < 0) return;
    const next = idx + direction;
    if (next < 0 || next >= cronJobRegistry.length) return;
    const reordered = [...cronJobRegistry];
    [reordered[idx], reordered[next]] = [reordered[next], reordered[idx]];
    await saveCronJobRegistry(reordered);
  }

  async function addSoulCronJobsFromRegistry() {
    if (!selectedSoul || !addCronJobRegistrySelection) return;
    await runAction("cron-from-registry", async () => {
      await api<CronJob[]>(`/api/souls/${encodeURIComponent(selectedSoul.soul_id)}/cron-jobs-from-registry`, {
        method: "POST",
        body: JSON.stringify({ names: [addCronJobRegistrySelection] }),
      });
      setAddCronJobRegistrySelection("");
      await refreshCronJobs(selectedSoul.soul_id);
    }).catch((cause) => {
      notifyError(cause);
    });
  }

  async function deleteSoulCronJob(jobId: string) {
    if (!selectedSoul) return;
    await runAction("cron-delete", async () => {
      await api<void>(`/api/souls/${encodeURIComponent(selectedSoul.soul_id)}/cron-jobs/${encodeURIComponent(jobId)}`, {
        method: "DELETE",
      });
      await refreshCronJobs(selectedSoul.soul_id);
    }).catch((cause) => {
      notifyError(cause);
    });
  }

  function startEditCronJob(job: CronJob) {
    setCronJobEditDraft({
      name: job.name,
      enabled: job.enabled,
      message: job.message,
      origin_channel: job.origin_channel ?? "",
      origin_chat_id: job.origin_chat_id ?? "",
      session_key: job.session_key ?? "",
      recurring_session_key_format: job.recurring_session_key_format ?? "",
      delete_after_run: job.delete_after_run,
      schedule_kind: job.schedule.kind === "every" ? "every" : "cron",
      every_seconds: job.schedule.every_ms ? String(job.schedule.every_ms / 1000) : "",
      cron_expr: job.schedule.expr ?? "",
      tz: job.schedule.tz ?? "",
    });
    setEditingCronJobId(job.id);
  }

  async function updateSoulCronJob(jobId: string) {
    if (!selectedSoul) return;
    if (cronJobEditDraft.schedule_kind === "every") {
      const everySeconds = parseInt(cronJobEditDraft.every_seconds, 10);
      if (isNaN(everySeconds) || everySeconds <= 0) {
        notifyError("every_seconds must be a positive integer");
        return;
      }
    }
    await runAction("cron-update", async () => {
      const schedule = cronJobEditDraft.schedule_kind === "every"
        ? { kind: "every", every_ms: parseInt(cronJobEditDraft.every_seconds, 10) * 1000 }
        : { kind: "cron", expr: cronJobEditDraft.cron_expr.trim(), tz: cronJobEditDraft.tz.trim() || null };
      const body: Record<string, unknown> = {
        name: cronJobEditDraft.name.trim() || null,
        enabled: cronJobEditDraft.enabled,
        message: cronJobEditDraft.message,
        origin_channel: cronJobEditDraft.origin_channel.trim() || null,
        origin_chat_id: cronJobEditDraft.origin_chat_id.trim() || null,
        session_key: cronJobEditDraft.session_key.trim() || null,
        recurring_session_key_format:
          cronJobEditDraft.recurring_session_key_format.trim() || null,
        delete_after_run: cronJobEditDraft.delete_after_run,
        schedule,
      };
      await api<CronJob>(`/api/souls/${encodeURIComponent(selectedSoul.soul_id)}/cron-jobs/${encodeURIComponent(jobId)}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      setEditingCronJobId(null);
      await refreshCronJobs(selectedSoul.soul_id);
    }).catch((cause) => {
      notifyError(cause);
    });
  }

  async function createSoulCronJob() {
    if (!selectedSoul) return;
    const name = cronJobCreateDraft.name.trim();
    if (!name) {
      notifyError("Cron job name is required");
      return;
    }
    let schedule: Record<string, unknown>;
    if (cronJobCreateDraft.schedule_kind === "every") {
      const everySeconds = parseInt(cronJobCreateDraft.every_seconds, 10);
      if (isNaN(everySeconds) || everySeconds <= 0) {
        notifyError("every_seconds must be a positive integer");
        return;
      }
      schedule = { kind: "every", every_ms: everySeconds * 1000 };
    } else {
      const expr = cronJobCreateDraft.cron_expr.trim();
      if (!expr) {
        notifyError("Cron expression is required");
        return;
      }
      schedule = { kind: "cron", expr, tz: cronJobCreateDraft.tz.trim() || null };
    }
    await runAction("cron-create", async () => {
      const body = {
        name,
        message: cronJobCreateDraft.message,
        origin_channel: cronJobCreateDraft.origin_channel.trim() || null,
        origin_chat_id: cronJobCreateDraft.origin_chat_id.trim() || null,
        origin_metadata: {},
        session_key: cronJobCreateDraft.session_key.trim() || null,
        recurring_session_key_format:
          cronJobCreateDraft.recurring_session_key_format.trim() || null,
        delete_after_run: cronJobCreateDraft.delete_after_run,
        schedule,
      };
      await api<CronJob>(`/api/souls/${encodeURIComponent(selectedSoul.soul_id)}/cron-jobs`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      setIsCreatingCronJob(false);
      setCronJobCreateDraft(EMPTY_CRON_CREATE_DRAFT);
      await refreshCronJobs(selectedSoul.soul_id);
    }).catch((cause) => {
      notifyError(cause);
    });
  }

  async function refreshSessions(
    soulId: string,
    overrides?: { page?: number; perPage?: number; order?: "asc" | "desc" },
  ): Promise<SessionSummary[]> {
    const page = overrides?.page ?? sessionsPage;
    const perPage = overrides?.perPage ?? sessionsPerPage;
    const order = overrides?.order ?? sessionSortOrder;
    const params = new URLSearchParams({
      limit: String(perPage),
      offset: String(page * perPage),
      order,
    });
    const response = await api<SessionListResponse>(
      `/api/souls/${encodeURIComponent(soulId)}/sessions?${params.toString()}`,
    );
    setSessions(response.items);
    setSessionsTotal(response.total);
    return response.items;
  }

  async function refreshPromptFiles(soulId: string, resetDraft = false): Promise<void> {
    const response = await api<SoulPromptFilesResponse>(`/api/souls/${encodeURIComponent(soulId)}/prompt-files`);
    setPromptFiles(response.files);
    if (!isEditingPromptFiles || resetDraft) {
      setPromptDraft(promptFilesToDraft(response.files));
      setPromptSelection(promptFilesToSelection());
    }
  }

  async function refreshCronJobs(soulId: string): Promise<void> {
    const response = await api<CronJob[]>(`/api/souls/${encodeURIComponent(soulId)}/cron-jobs`);
    setCronJobs(response);
  }

  async function refreshMcpServers(preferredName?: string): Promise<void> {
    const nextServers = await api<MCPServer[]>("/api/mcp-servers");
    setMcpServers(nextServers);
    if (!nextServers.length) {
      setSelectedMcpServerName("");
      setMcpDraft(getEmptyMcpDraft());
      setMcpMode("create");
      return;
    }
    const nextSelected =
      preferredName && nextServers.some((server) => server.name === preferredName)
        ? preferredName
        : selectedMcpServerName && nextServers.some((server) => server.name === selectedMcpServerName)
          ? selectedMcpServerName
          : nextServers[0].name;
    setSelectedMcpServerName(nextSelected);
    const server = nextServers.find((item) => item.name === nextSelected);
    if (server) {
      setMcpDraft(mcpConfigToDraft(server.config));
    }
    if (mcpMode !== "create") {
      setMcpMode("view");
    }
  }

  async function refreshModelPresets(): Promise<void> {
    setModelPresets(await api<ModelPreset[]>("/api/model-presets"));
  }

  useEffect(() => {
    if (initializedRef.current) {
      return;
    }
    initializedRef.current = true;
    void (async () => {
      try {
        await refreshSouls();
        await refreshChannels();
        await refreshNanobotTools();
        await refreshDisabledTools();
        await refreshSkillRegistry();
        await refreshCronJobRegistry();
        await refreshMcpServers();
        await refreshModelPresets();
      } catch (cause) {
        notifyError(cause);
      }
    })();
  }, []);

  useEffect(() => {
    function handlePopState() {
      const focus = getFocusFromUrl();
      initialFocusRef.current = focus;
      setSelectedSoulId(focus.soulId);
      setActiveSubPath(focus.subPath);
      setSessionKey(focus.sessionKey);
    }
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    if (!isCreatingSoul && !activeRegistryDialog && !activeSoulDialog && !forkDraft) {
      return;
    }
    const previousOverflow = document.body.style.overflow;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !pending) {
        // The fork dialog portals in last, so it is the one on top.
        if (forkDraft) {
          setForkDraft(null);
          setForkError("");
        } else if (isCreatingSoul) {
          closeCreateSoulDialog();
        } else if (activeRegistryDialog) {
          setActiveRegistryDialog(null);
        } else {
          setActiveSoulDialog(null);
        }
      }
    }
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [activeRegistryDialog, activeSoulDialog, forkDraft, isCreatingSoul, pending]);

  useEffect(() => {
    if (!selectedSoul) {
      return;
    }
    const pendingSessionKey = initialFocusRef.current.soulId === selectedSoul.soul_id ? initialFocusRef.current.sessionKey : null;
    setDraft(overridesToDraft(selectedSoul.overrides));
    setIsEditingSoul(false);
    setIsCreatingSoul(false);
    setPromptFiles([]);
    setCronJobs(null);
    setPromptDraft(getEmptyPromptDraft());
    setPromptSelection(getEmptyPromptSelection());
    setIsEditingPromptFiles(false);
    setSoulError("");
    setSessionDetail(null);
    setSessionKey(pendingSessionKey);
    dispatchTranscript({ type: "clear" });
    socketRef.current?.close();
    socketRef.current = null;
    setSocketState("closed");
    void refreshPromptFiles(selectedSoul.soul_id).catch((cause) => {
      notifyError(cause);
    });
    void refreshCronJobs(selectedSoul.soul_id).catch((cause) => {
      notifyError(cause);
    });
    // Restore the session focused via the URL once the soul is resolved.
    // This must happen here (not in the sessions-list effect below) because
    // loadSession needs `selectedSoul`, which is null on the first render —
    // at that point only `selectedSoulId` is known from the URL. The list
    // effect runs first and would consume/clear initialFocusRef too early.
    if (pendingSessionKey) {
      void loadSession(pendingSessionKey);
    }
    initialFocusRef.current = { soulId: "", subPath: "", sessionKey: null };
  }, [selectedSoul?.soul_id]);

  useEffect(() => {
    if (!selectedSoulId) {
      setSessions([]);
      setSessionsTotal(0);
      return;
    }
    setSessions([]);
    setSessionsTotal(0);
    let cancelled = false;
    void (async () => {
      try {
        await refreshSessions(selectedSoulId);
      } catch (cause) {
        if (!cancelled) notifyError(cause);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedSoulId, sessionsPage, sessionsPerPage, sessionSortOrder]);

  useEffect(() => {
    syncFocusToUrl(selectedSoulId, sessionKey, activeSubPath);
  }, [selectedSoulId, sessionKey, activeSubPath]);

  useEffect(() => {
    setSessionsPage(0);
  }, [selectedSoulId, sessionsPerPage, sessionSortOrder]);

  useEffect(() => {
    if (!sessionKey) {
      setShowConversationTopButton(false);
      return;
    }

    let animationFrame = 0;
    const updateConversationTopButton = () => {
      window.cancelAnimationFrame(animationFrame);
      animationFrame = window.requestAnimationFrame(() => {
        const conversationBox = conversationBoxRef.current;
        setShowConversationTopButton(
          conversationBox !== null && conversationBox.getBoundingClientRect().top < 0,
        );
      });
    };

    updateConversationTopButton();
    window.addEventListener("scroll", updateConversationTopButton, { passive: true });
    window.addEventListener("resize", updateConversationTopButton);
    return () => {
      window.cancelAnimationFrame(animationFrame);
      window.removeEventListener("scroll", updateConversationTopButton);
      window.removeEventListener("resize", updateConversationTopButton);
    };
  }, [sessionKey, sessions.length, sessionsTotal]);

  useEffect(() => {
    let savedPosition: FloatingButtonPosition | null = null;
    try {
      const rawPosition = window.localStorage.getItem(CONVERSATION_TOP_BUTTON_POSITION_KEY);
      if (rawPosition) {
        const parsedPosition = JSON.parse(rawPosition) as Partial<FloatingButtonPosition>;
        if (Number.isFinite(parsedPosition.x) && Number.isFinite(parsedPosition.y)) {
          savedPosition = {
            x: parsedPosition.x as number,
            y: parsedPosition.y as number,
          };
        }
      }
    } catch {
      savedPosition = null;
    }

    setConversationTopButtonPosition(clampConversationTopButtonPosition(
      savedPosition ?? getDefaultConversationTopButtonPosition(),
    ));

    const keepConversationTopButtonInViewport = () => {
      setConversationTopButtonPosition((current) => (
        current ? clampConversationTopButtonPosition(current) : current
      ));
    };
    window.addEventListener("resize", keepConversationTopButtonInViewport);
    return () => {
      window.removeEventListener("resize", keepConversationTopButtonInViewport);
    };
  }, []);

  useEffect(() => {
    if (soulGroupFilter && !allSoulGroups.includes(soulGroupFilter)) {
      setSoulGroupFilter("");
    }
  }, [soulGroupFilter, allSoulGroups]);

  useEffect(() => {
    const selected = mcpServers.find((server) => server.name === selectedMcpServerName);
    if (!selected) {
      return;
    }
    setMcpDraft(mcpConfigToDraft(selected.config));
    if (mcpMode !== "create") {
      setMcpMode("view");
    }
  }, [mcpServers, selectedMcpServerName]);

  useEffect(() => {
    const soulId = selectedSoul?.soul_id;
    if (!soulId || !selectedSoul.running || !sessionKey) {
      socketRef.current?.close();
      socketRef.current = null;
      setSocketState("closed");
      return;
    }
    setSocketState("connecting");
    const url = new URL(`${getWsBase()}/api/ws/souls/${encodeURIComponent(soulId)}/chat`);
    url.searchParams.set("session_key", sessionKey);
    url.searchParams.set("channel", DEFAULT_CHAT_CHANNEL);
    url.searchParams.set("chat_id", DEFAULT_CHAT_ID);
    const socket = new WebSocket(url);
    socketRef.current = socket;
    socket.onopen = () => setSocketState("open");
    socket.onclose = () => {
      if (socketRef.current === socket) {
        socketRef.current = null;
        setSocketState("closed");
      }
    };
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data) as StreamMessage;
      if (message.type === "reset") {
        dispatchTranscript({ type: "reset_stream", message });
        return;
      }
      if (message.type === "chunk") {
        dispatchTranscript({ type: "stream_chunk", message });
        return;
      }
      dispatchTranscript({ type: "finalize", message });
      setSessionDetail((current) => current ? {
        ...current,
        history_end: Math.max(current.history_end, message.history_index + 1),
        total_messages: Math.max(current.total_messages, message.history_index + 1),
      } : current);
      void refreshSessions(soulId).catch(() => {});
    };
    return () => {
      socket.close();
    };
  }, [selectedSoul?.soul_id, selectedSoul?.running, sessionKey, socketEpoch]);

  async function runAction(action: string, work: () => Promise<void>) {
    setPending(action);
    try {
      await work();
    } catch (cause) {
      throw cause;
    } finally {
      setPending("");
    }
  }

  function resetCreateSoulForm() {
    setCreateSoulId("");
    setCreateSoulDraft(getEmptyDraftOverrides());
    setCreateSoulCronJobNames([]);
    setCreateSoulSkillDrafts({});
  }

  function openCreateSoulDialog() {
    resetCreateSoulForm();
    setSoulError("");
    setIsCreatingSoul(true);
  }

  function closeCreateSoulDialog() {
    setIsCreatingSoul(false);
    resetCreateSoulForm();
  }

  function toggleCreateSoulSkill(skillPath: string, enabled: boolean) {
    setCreateSoulSkillDrafts((current) => {
      if (!enabled) {
        const next = { ...current };
        delete next[skillPath];
        return next;
      }
      return {
        ...current,
        [skillPath]: {
          enabled: true,
          mode: current[skillPath]?.mode ?? "symlink",
          target_name: current[skillPath]?.target_name ?? "",
        },
      };
    });
  }

  function updateCreateSoulSkillMode(skillPath: string, mode: "symlink" | "copy") {
    setCreateSoulSkillDrafts((current) => ({
      ...current,
      [skillPath]: {
        enabled: true,
        mode,
        target_name: current[skillPath]?.target_name ?? "",
      },
    }));
  }

  function updateCreateSoulSkillTarget(skillPath: string, targetName: string) {
    setCreateSoulSkillDrafts((current) => ({
      ...current,
      [skillPath]: {
        enabled: true,
        mode: current[skillPath]?.mode ?? "symlink",
        target_name: targetName,
      },
    }));
  }

  async function createSoul() {
    if (!createSoulId.trim()) {
      notifyError("soul_id is required");
      return;
    }
    let createdSoulId: string | null = null;
    try {
      await runAction("create", async () => {
        const selectedSkills = Object.entries(createSoulSkillDrafts).filter(([, skill]) => skill.enabled);
        const requestedOverrides = draftToOverrides(createSoulDraft);
        const shouldDelayAutostart = selectedSkills.length > 0 && requestedOverrides.autostart;
        const createOverrides = shouldDelayAutostart
          ? { ...requestedOverrides, autostart: false }
          : requestedOverrides;
        const created = await api<Soul>("/api/souls", {
          method: "POST",
          body: JSON.stringify({
            soul_id: createSoulId.trim(),
            overrides: createOverrides,
            cron_job_registry_names: createSoulCronJobNames,
          }),
        });
        createdSoulId = created.soul_id;
        for (const [skillPath, skill] of selectedSkills) {
          await api<SoulSkill[]>(`/api/souls/${encodeURIComponent(created.soul_id)}/skills`, {
            method: "POST",
            body: JSON.stringify({
              skill_path: skillPath,
              name: skill.target_name.trim() || null,
              mode: skill.mode,
            }),
          });
        }
        if (shouldDelayAutostart) {
          await api<Soul>(`/api/souls/${encodeURIComponent(created.soul_id)}`, {
            method: "PATCH",
            body: JSON.stringify({ overrides: requestedOverrides }),
          });
          await api<Soul>(`/api/souls/${encodeURIComponent(created.soul_id)}/start`, {
            method: "POST",
          });
        }
        resetCreateSoulForm();
        setIsCreatingSoul(false);
        navigateToFocus(created.soul_id);
        setActiveSubPath("");
        await refreshSouls(created.soul_id);
        await refreshSessions(created.soul_id);
      });
    } catch (cause) {
      notifyError(cause);
      if (createdSoulId) {
        await refreshSouls(createdSoulId).catch((refreshCause) => {
          notifyError(refreshCause);
        });
      }
    }
  }

  async function updateSoul() {
    if (!selectedSoul) {
      return;
    }
    setSoulError("");
    try {
      await runAction("update", async () => {
        if (selectedSoul.running) {
          socketRef.current?.close();
          socketRef.current = null;
          setSocketState("closed");
          await api<Soul>(`/api/souls/${encodeURIComponent(selectedSoul.soul_id)}/stop`, {
            method: "POST",
          });
        }
        await api<Soul>(`/api/souls/${encodeURIComponent(selectedSoul.soul_id)}`, {
          method: "PATCH",
          body: JSON.stringify({ overrides: draftToOverrides(draft) }),
        });
        if (selectedSoul.running) {
          await api<Soul>(`/api/souls/${encodeURIComponent(selectedSoul.soul_id)}/start`, {
            method: "POST",
          });
          setSocketEpoch((current) => current + 1);
        }
        await refreshSouls(selectedSoul.soul_id);
        setIsEditingSoul(false);
      });
    } catch (cause) {
      setSoulError(getErrorMessage(cause));
    }
  }

  async function updatePromptFiles() {
    if (!selectedSoul) {
      return;
    }
    setSoulError("");
    try {
      await runAction("prompt-files", async () => {
        if (selectedSoul.running) {
          await api<Soul>(`/api/souls/${encodeURIComponent(selectedSoul.soul_id)}/stop`, {
            method: "POST",
          });
        }
        const response = await api<SoulPromptFilesResponse>(`/api/souls/${encodeURIComponent(selectedSoul.soul_id)}/prompt-files`, {
          method: "PATCH",
          body: JSON.stringify({
            files: SOUL_PROMPT_FILE_NAMES.filter((name) => promptSelection[name]).map((name) => ({
              name,
              content: promptDraft[name],
            })),
          }),
        });
        if (selectedSoul.running) {
          await api<Soul>(`/api/souls/${encodeURIComponent(selectedSoul.soul_id)}/start`, {
            method: "POST",
          });
        }
        setPromptFiles(response.files);
        setPromptDraft(promptFilesToDraft(response.files));
        setPromptSelection(promptFilesToSelection());
        await refreshSouls(selectedSoul.soul_id);
        setIsEditingPromptFiles(false);
      });
    } catch (cause) {
      setSoulError(getErrorMessage(cause));
    }
  }

  async function toggleSoulRunning() {
    if (!selectedSoul) {
      return;
    }
    try {
      await runAction(selectedSoul.running ? "stop" : "start", async () => {
        const action = selectedSoul.running ? "stop" : "start";
        await api<Soul>(`/api/souls/${encodeURIComponent(selectedSoul.soul_id)}/${action}`, {
          method: "POST",
        });
        await refreshSouls(selectedSoul.soul_id);
      });
    } catch (cause) {
      notifyError(cause);
    }
  }

  async function deleteSoul() {
    if (!selectedSoul) {
      return;
    }
    if (!window.confirm(`Delete soul ${selectedSoul.soul_id}?`)) {
      return;
    }
    const soulId = selectedSoul.soul_id;
    try {
      await runAction("delete", async () => {
        await api<void>(`/api/souls/${encodeURIComponent(soulId)}`, { method: "DELETE" });
        navigateToFocus("");
        setActiveSubPath("");
        await refreshSouls();
      });
    } catch (cause) {
      notifyError(cause);
    }
  }

  async function fetchSessionWindow(
    key: string,
    options?: { before?: number },
  ): Promise<SessionDetail> {
    if (!selectedSoul) {
      throw new Error("No soul selected");
    }
    const params = new URLSearchParams();
    if (typeof options?.before === "number") {
      params.set("before", String(options.before));
    }
    const queryString = params.toString();
    const query = queryString ? `?${queryString}` : "";
    return api<SessionDetail>(
      `/api/souls/${encodeURIComponent(selectedSoul.soul_id)}/sessions/${encodeURIComponent(key)}${query}`,
    );
  }

  async function loadSession(key: string) {
    if (!selectedSoul) {
      return;
    }
    try {
      await runAction("session", async () => {
        socketRef.current?.close();
        socketRef.current = null;
        setSocketState("closed");
        dispatchTranscript({ type: "clear" });
        const detail = await fetchSessionWindow(key);
        setSessionDetail(sessionMetadata(detail));
        dispatchTranscript({ type: "merge_history", messages: detail.messages });
        setSessionKey(key);
        setOlderMessagesPending(false);
        setSocketEpoch((current) => current + 1);
      });
    } catch (cause) {
      notifyError(cause);
    }
  }

  async function loadOlderMessages() {
    if (!sessionKey || !sessionDetail || !canLoadOlderMessages) {
      return;
    }
    setOlderMessagesPending(true);
    try {
      const detail = await fetchSessionWindow(sessionKey, {
        before: sessionDetail.history_start,
      });
      dispatchTranscript({ type: "merge_history", messages: detail.messages });
      setSessionDetail((current) => current ? {
        ...current,
        created_at: detail.created_at,
        updated_at: detail.updated_at,
        metadata: detail.metadata,
        last_consolidated: detail.last_consolidated,
        history_start: detail.history_start,
      } : sessionMetadata(detail));
    } catch (cause) {
      notifyError(cause);
    } finally {
      setOlderMessagesPending(false);
    }
  }

  async function createSession() {
    if (!selectedSoul) {
      return;
    }
    const key = createSessionKey.trim();
    if (!key) {
      notifyError("Session key is required");
      return;
    }
    await runAction("create-session", async () => {
      socketRef.current?.close();
      socketRef.current = null;
      setSocketState("closed");
      const detail = await api<SessionDetail>(`/api/souls/${encodeURIComponent(selectedSoul.soul_id)}/sessions`, {
        method: "POST",
        body: JSON.stringify({ key }),
      });
      setSessionDetail(sessionMetadata(detail));
      dispatchTranscript({ type: "replace_history", messages: detail.messages });
      setSessionKey(key);
      setCreateSessionKey("");
      setSessionsPage(0);
      await refreshSessions(selectedSoul.soul_id, { page: 0 });
      setSocketEpoch((current) => current + 1);
    }).catch((cause) => {
      notifyError(cause);
    });
  }

  async function deleteSession(key: string) {
    if (!selectedSoul) {
      return;
    }
    if (!window.confirm(`Permanently delete session ${key}?`)) {
      return;
    }
    const deletingActiveSession = sessionKey === key;
    const nextPage = sessions.length === 1 && sessionsPage > 0 ? sessionsPage - 1 : sessionsPage;
    await runAction("delete-session", async () => {
      if (deletingActiveSession) {
        socketRef.current?.close();
        socketRef.current = null;
        setSocketState("closed");
      }
      await api<void>(
        `/api/souls/${encodeURIComponent(selectedSoul.soul_id)}/sessions/${encodeURIComponent(key)}`,
        { method: "DELETE" },
      );
      if (deletingActiveSession) {
        setSessionDetail(null);
        setSessionKey(null);
        setOlderMessagesPending(false);
        dispatchTranscript({ type: "clear" });
      }
      setSessionsPage(nextPage);
      await refreshSessions(selectedSoul.soul_id, { page: nextPage });
      toast.success(`Session ${key} deleted`);
    }).catch((cause) => {
      if (deletingActiveSession) {
        setSocketEpoch((current) => current + 1);
      }
      notifyError(cause);
    });
  }

  /**
   * Open the fork composer. *messageCount* is the prefix length to copy: one
   * past the reply the fork was taken from, so the branch opens on a finished
   * turn and the next prompt is the user's.
   */
  function openForkDialog(messageCount: number, cutPoint: string) {
    if (!sessionKey || !sessionDetail) {
      return;
    }
    setForkError("");
    setForkDraft({
      sourceKey: sessionKey,
      messageCount,
      totalCount: sessionDetail.total_messages,
      cutPoint,
      targetKey: suggestForkKey(sessionKey, sessions.map((session) => session.key)),
    });
  }

  async function forkSession() {
    if (!selectedSoul || !forkDraft) {
      return;
    }
    const { sourceKey, messageCount } = forkDraft;
    const targetKey = forkDraft.targetKey.trim();
    const invalid = validateSessionKey(targetKey);
    if (invalid) {
      setForkError(invalid);
      return;
    }
    await runAction("fork-session", async () => {
      // Create first: until this returns the current session is untouched, so a
      // rejected fork leaves the dialog open over a live chat.
      const created = await api<SessionSummary>(
        `/api/souls/${encodeURIComponent(selectedSoul.soul_id)}/sessions/${encodeURIComponent(sourceKey)}/fork`,
        {
          method: "POST",
          body: JSON.stringify({ target_session_key: targetKey, message_count: messageCount }),
        },
      );
      socketRef.current?.close();
      socketRef.current = null;
      setSocketState("closed");
      const detail = await fetchSessionWindow(created.key);
      setSessionDetail(sessionMetadata(detail));
      dispatchTranscript({ type: "replace_history", messages: detail.messages });
      setSessionKey(created.key);
      setOlderMessagesPending(false);
      setSessionsPage(0);
      await refreshSessions(selectedSoul.soul_id, { page: 0 });
      setSocketEpoch((current) => current + 1);
      setForkDraft(null);
      toast.success(`Forked ${sourceKey} into ${created.key}`);
    }).catch((cause) => {
      setForkError(getErrorMessage(cause));
    });
  }

  async function updateMcpServer() {
    if (!selectedMcpServerName) {
      return;
    }
    try {
      await runAction("mcp", async () => {
        await api<MCPServer>(`/api/mcp-servers/${encodeURIComponent(selectedMcpServerName)}`, {
          method: "PATCH",
          body: JSON.stringify({ config: draftToMcpPayload(mcpDraft) }),
        });
        await refreshMcpServers(selectedMcpServerName);
        setMcpMode("view");
      });
    } catch (cause) {
      notifyError(cause);
    }
  }

  async function deleteMcpServer() {
    if (!selectedMcpServerName) {
      return;
    }
    const deletedName = selectedMcpServerName;
    if (!window.confirm(`Delete MCP server ${deletedName}?`)) {
      return;
    }
    try {
      await runAction("mcp-delete", async () => {
        await api<void>(`/api/mcp-servers/${encodeURIComponent(deletedName)}`, {
          method: "DELETE",
        });
        setDraft((current) => ({
          ...current,
          mcp_servers: current.mcp_servers.filter((name) => name !== deletedName),
        }));
        await refreshMcpServers();
        setMcpMode("view");
      });
    } catch (cause) {
      notifyError(cause);
    }
  }

  async function createMcpServer() {
    const name = createMcpServerName.trim();
    if (!name) {
      notifyError("MCP server name is required");
      return;
    }
    try {
      await runAction("mcp-create", async () => {
        await api<MCPServer>("/api/mcp-servers", {
          method: "POST",
          body: JSON.stringify({
            name,
            config: draftToMcpPayload(createMcpDraft),
          }),
        });
        setCreateMcpServerName("");
        setCreateMcpDraft(getEmptyMcpDraft());
        await refreshMcpServers(name);
        setMcpMode("view");
      });
    } catch (cause) {
      notifyError(cause);
    }
  }

  function resizeChatInput(): void {
    const input = chatInputRef.current;
    if (!input) {
      return;
    }
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, CHAT_INPUT_MAX_HEIGHT_PX)}px`;
  }

  function sendChat(): void {
    const content = chatInput.trim();
    if (!content || socketState !== "open") {
      return;
    }
    const socket = socketRef.current;
    if (!socket) {
      return;
    }
    pendingUserMessageIdRef.current += 1;
    const clientMessageId = `${Date.now()}-${pendingUserMessageIdRef.current}`;
    socket.send(JSON.stringify({ content, client_message_id: clientMessageId }));
    dispatchTranscript({
      type: "send",
      message: { id: clientMessageId, content, sentAt: new Date().toISOString() },
    });
    setChatInput("");
  }

  async function submitChat(event: FormEvent) {
    event.preventDefault();
    sendChat();
  }

  function handleChatInputKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) {
      return;
    }
    const isMac = /Mac|iPhone|iPad|iPod/.test(window.navigator.platform);
    const shouldSend = isMac ? event.metaKey : event.ctrlKey;
    if (!shouldSend) {
      return;
    }
    event.preventDefault();
    sendChat();
  }

  function handleChatInputFocus(): void {
    if (!isChatPinnedToBottom) {
      return;
    }
    // Give the on-screen keyboard time to resize the visual viewport.
    window.setTimeout(() => {
      chatEndRef.current?.scrollIntoView({ behavior: "auto", block: "end" });
    }, 250);
  }

  function getChatScrollBehavior(): ScrollBehavior {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  }

  function jumpToChatEnd(): void {
    setIsChatPinnedToBottom(true);
    chatEndRef.current?.scrollIntoView({
      behavior: getChatScrollBehavior(),
      block: "end",
    });
  }

  function jumpToConversationTop(): void {
    const conversationBox = conversationBoxRef.current;
    if (!conversationBox) {
      return;
    }
    const top = window.scrollY + conversationBox.getBoundingClientRect().top - window.innerHeight / 2;
    window.scrollTo({
      top: Math.max(0, top),
      behavior: getChatScrollBehavior(),
    });
  }

  /** Visual viewport, so the button stays reachable when a mobile keyboard is open. */
  function getViewportSize(): { width: number; height: number } {
    const viewport = window.visualViewport;
    return {
      width: viewport ? viewport.width : window.innerWidth,
      height: viewport ? viewport.height : window.innerHeight,
    };
  }

  function getDefaultConversationTopButtonPosition(): FloatingButtonPosition {
    const buttonSize = 44;
    const edgeOffset = 20;
    const composerClearance = 92; // keeps the button off the sticky composer
    const viewport = getViewportSize();
    return {
      x: viewport.width - buttonSize - edgeOffset,
      y: viewport.height - buttonSize - edgeOffset - composerClearance,
    };
  }

  function clampConversationTopButtonPosition(position: FloatingButtonPosition): FloatingButtonPosition {
    const edgeOffset = 8;
    const buttonBounds = conversationTopButtonRef.current?.getBoundingClientRect();
    const buttonWidth = buttonBounds?.width ?? 44;
    const buttonHeight = buttonBounds?.height ?? 44;
    const viewport = getViewportSize();
    return {
      x: Math.min(Math.max(position.x, edgeOffset), Math.max(edgeOffset, viewport.width - buttonWidth - edgeOffset)),
      y: Math.min(Math.max(position.y, edgeOffset), Math.max(edgeOffset, viewport.height - buttonHeight - edgeOffset)),
    };
  }

  function persistConversationTopButtonPosition(position: FloatingButtonPosition): void {
    try {
      window.localStorage.setItem(
        CONVERSATION_TOP_BUTTON_POSITION_KEY,
        JSON.stringify(position),
      );
    } catch {
      // Keep dragging functional when browser storage is unavailable.
    }
  }

  function startDraggingConversationTopButton(event: ReactPointerEvent<HTMLButtonElement>): void {
    if (event.button !== 0) {
      return;
    }
    const bounds = event.currentTarget.getBoundingClientRect();
    const startPosition = conversationTopButtonPosition ?? { x: bounds.left, y: bounds.top };
    conversationTopButtonDragRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startPosition,
      position: startPosition,
      moved: false,
    };
    suppressConversationTopButtonClickRef.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsDraggingConversationTopButton(true);
  }

  function dragConversationTopButton(event: ReactPointerEvent<HTMLButtonElement>): void {
    const drag = conversationTopButtonDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    const deltaX = event.clientX - drag.startClientX;
    const deltaY = event.clientY - drag.startClientY;
    if (!drag.moved && Math.hypot(deltaX, deltaY) < 4) {
      return;
    }
    drag.moved = true;
    drag.position = clampConversationTopButtonPosition({
      x: drag.startPosition.x + deltaX,
      y: drag.startPosition.y + deltaY,
    });
    setConversationTopButtonPosition(drag.position);
  }

  function stopDraggingConversationTopButton(event: ReactPointerEvent<HTMLButtonElement>): void {
    const drag = conversationTopButtonDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    conversationTopButtonDragRef.current = null;
    setIsDraggingConversationTopButton(false);
    if (drag.moved) {
      suppressConversationTopButtonClickRef.current = true;
      persistConversationTopButtonPosition(drag.position);
      window.setTimeout(() => {
        suppressConversationTopButtonClickRef.current = false;
      }, 0);
    }
  }

  function cancelDraggingConversationTopButton(event: ReactPointerEvent<HTMLButtonElement>): void {
    const drag = conversationTopButtonDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    conversationTopButtonDragRef.current = null;
    setIsDraggingConversationTopButton(false);
    if (drag.moved) {
      persistConversationTopButtonPosition(drag.position);
    }
  }

  function activateConversationTopButton(event: ReactMouseEvent<HTMLButtonElement>): void {
    if (suppressConversationTopButtonClickRef.current) {
      event.preventDefault();
      suppressConversationTopButtonClickRef.current = false;
      return;
    }
    jumpToConversationTop();
  }

  async function saveSkillRegistry(items: string[]) {
    const normalized = items.map((item) => item.trim()).filter(Boolean);
    await runAction("skill-registry", async () => {
      const response = await api<SkillRegistryResponse>("/api/skill-registry", {
        method: "PATCH",
        body: JSON.stringify({ items: normalized }),
      });
      setSkillPools(response.pools);
      setIsEditingSkillRegistry(false);
      setNewSkillRegistryPath("");
      const stillExists = response.pools.some((pool) =>
        pool.skills.some((skill) => skill.skill_path === addSkillSelection),
      );
      if (addSkillSelection && !stillExists) {
        setAddSkillSelection("");
      }
      setCreateSoulSkillDrafts((current) => {
        const validSkillPaths = new Set(
          response.pools.flatMap((pool) => pool.skills.map((skill) => skill.skill_path)),
        );
        return Object.fromEntries(
          Object.entries(current).filter(([skillPath]) => validSkillPaths.has(skillPath)),
        );
      });
    }).catch((cause) => {
      notifyError(cause);
    });
  }

  async function addSkillRegistryEntry() {
    const item = newSkillRegistryPath.trim();
    if (!item) {
      notifyError("Skill pool path is required");
      return;
    }
    await saveSkillRegistry([...skillPools.map((entry) => entry.path), item]);
  }

  async function deleteSkillRegistryEntry(path: string) {
    await saveSkillRegistry(skillPools.map((entry) => entry.path).filter((item) => item !== path));
  }

  async function addSoulSkill() {
    if (!selectedSoul) return;
    const skill_path = addSkillSelection;
    if (!skill_path) {
      notifyError("Pick a skill from the pools");
      return;
    }
    const targetName = addSkillTargetName.trim();
    await runAction("soul-skill-add", async () => {
      const response = await api<SoulSkill[]>(`/api/souls/${encodeURIComponent(selectedSoul.soul_id)}/skills`, {
        method: "POST",
        body: JSON.stringify({
          skill_path,
          name: targetName || null,
          mode: addSkillMode,
        }),
      });
      setSouls((current) => current.map((soul) => (
        soul.soul_id === selectedSoul.soul_id ? { ...soul, skills: response } : soul
      )));
      setAddSkillSelection("");
      setAddSkillTargetName("");
      setAddSkillMode("symlink");
    }).catch((cause) => {
      notifyError(cause);
    });
  }

  async function deleteSoulSkill(name: string) {
    if (!selectedSoul) return;
    const skill = selectedSoul.skills.find((entry) => entry.name === name);
    const isLink = !!skill?.link_target;
    const message = isLink
      ? `Remove the soft link "${name}" from this soul? The pool source will be untouched.`
      : `Permanently delete the soul-specific skill "${name}"? Its workspace files will be removed.`;
    if (!window.confirm(message)) {
      return;
    }
    await runAction("soul-skill-delete", async () => {
      await api<void>(`/api/souls/${encodeURIComponent(selectedSoul.soul_id)}/skills/${encodeURIComponent(name)}`, {
        method: "DELETE",
      });
      const response = await api<SoulSkill[]>(`/api/souls/${encodeURIComponent(selectedSoul.soul_id)}/skills`);
      setSouls((current) => current.map((soul) => (
        soul.soul_id === selectedSoul.soul_id ? { ...soul, skills: response } : soul
      )));
    }).catch((cause) => {
      notifyError(cause);
    });
  }

  const runningCount = souls.filter((soul) => soul.running).length;
  const chatHistory = transcript.messages;
  const hasStreamingTurn = !!transcript.reasoning || !!transcript.answer
    || transcript.tools.length > 0 || transcript.toolHints.length > 0;
  const isAwaitingResponse = transcript.pending.length > 0 && !hasStreamingTurn;
  const isTurnInFlight = hasStreamingTurn || isAwaitingResponse;
  const isChatReady = !!selectedSoul?.running && socketState === "open";
  const chatSendShortcut = /Mac|iPhone|iPad|iPod/.test(window.navigator.platform) ? "Cmd+Enter" : "Ctrl+Enter";
  const chatPlaceholder = !selectedSoul?.running
    ? "Start this soul to chat"
    : socketState === "connecting"
      ? "Connecting to the soul..."
      : socketState !== "open"
        ? "Chat connection closed - press Reconnect above"
        : `Message this soul - Enter for a new line, ${chatSendShortcut} sends`;
  const canLoadOlderMessages = !!sessionDetail && sessionDetail.history_start > 0;

  const activeSessionFork = sessionDetail ? readSessionFork(sessionDetail.metadata) : null;
  // Forking copies the persisted file, so it only makes sense between turns.
  const canForkSession = !!selectedSoul && !!sessionKey && !!sessionDetail && !isTurnInFlight && !pending;
  const forkTargetKey = forkDraft?.targetKey.trim() ?? "";
  const forkMessage = forkError || (forkTargetKey ? validateSessionKey(forkTargetKey) : "");

  const skillPoolCount = skillPools.length;
  const cronRegistryCount = cronJobRegistry.length;
  const mcpServerCount = mcpServers.length;
  const globalDisabledToolCount = globalDisabledTools.length;
  const selectedSoulSkillCount = selectedSoul?.skills.length ?? 0;
  const selectedSoulCronJobCount = cronJobs?.length ?? 0;
  const selectedSoulPromptFileCount = promptFiles.filter((file) => file.exists).length;
  const isSoulPage = Boolean(selectedSoulId);
  const isClonePage = isSoulPage && activeSubPath === "clone";

  // The transcript follows the stream only while the reader is already at the end.
  useEffect(() => {
    const anchor = chatEndRef.current;
    if (!sessionKey || !anchor) {
      setIsChatPinnedToBottom(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => setIsChatPinnedToBottom(entries[entries.length - 1].isIntersecting),
      { rootMargin: "0px 0px 160px 0px" },
    );
    observer.observe(anchor);
    return () => observer.disconnect();
  }, [sessionKey]);

  // Follow the end by page height, not by message counts: the transcript keeps
  // growing after its last state update (markdown, tool blocks, fonts), and the
  // session list above it loads later and pushes the whole conversation down.
  useEffect(() => {
    if (!sessionKey || !isChatPinnedToBottom) {
      return;
    }
    const scrollToChatEnd = () => {
      window.cancelAnimationFrame(chatScrollFrameRef.current);
      chatScrollFrameRef.current = window.requestAnimationFrame(() => {
        chatEndRef.current?.scrollIntoView({ behavior: "auto", block: "end" });
      });
    };
    scrollToChatEnd();
    const observer = new ResizeObserver(scrollToChatEnd);
    observer.observe(document.documentElement);
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(chatScrollFrameRef.current);
    };
  }, [sessionKey, isChatPinnedToBottom]);

  useEffect(() => {
    resizeChatInput();
  }, [sessionKey, chatInput]);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) {
      return;
    }
    const keepFloatingButtonInViewport = () => {
      setConversationTopButtonPosition((current) => (
        current ? clampConversationTopButtonPosition(current) : current
      ));
    };
    viewport.addEventListener("resize", keepFloatingButtonInViewport);
    return () => viewport.removeEventListener("resize", keepFloatingButtonInViewport);
  }, []);

  return (
    <div className="app-shell">
      <Toaster richColors position="top-center" expand visibleToasts={3} />
      <header className="hero">
        <div>
          <p className="eyebrow">nanobot soulboard</p>
          <h1>
            {isClonePage
              ? `Clone ${selectedSoulId}.`
              : isSoulPage
                ? `${selectedSoulId} soul console.`
                : "Operator console for soul switching and global configuration."}
          </h1>
        </div>
        <div className="hero-side">
          {isSoulPage ? (
            <button
              type="button"
              className="ghost"
              onClick={() => {
                navigateToFocus("");
                setSelectedSoulId("");
                setActiveSubPath("");
                setSessionKey(null);
              }}
            >
              ← All souls
            </button>
          ) : null}
          <div className="hero-stats">
            {selectedSoul ? (
              <div className="stat-card soul-description-card">
                <span>description</span>
                <p>{selectedSoul.overrides.description || "No description"}</p>
              </div>
            ) : null}
            <div className="stat-card">
              <span>souls</span>
              <strong>{souls.length}</strong>
            </div>
            <div className="stat-card">
              <span>running</span>
              <strong>{runningCount}</strong>
            </div>
          </div>
        </div>
      </header>

      <main className={`grid ${isClonePage ? "clone-page" : isSoulPage ? "soul-page" : "home-page"}`}>
        {isClonePage && selectedSoul ? (
          <CloneSoulPage
            key={selectedSoul.soul_id}
            source={selectedSoul}
            enabledChannels={enabledChannels}
            allSoulGroups={allSoulGroups}
            mcpServers={mcpServers}
            modelPresets={modelPresets}
            nanobotTools={nanobotTools}
            globalDisabledTools={globalDisabledTools}
            onCancel={() => {
              navigateToFocus(selectedSoul.soul_id);
              setActiveSubPath("");
              setSessionKey(null);
            }}
            onCloned={async (created) => {
              navigateToFocus(created.soul_id);
              setActiveSubPath("");
              setSelectedSoulId(created.soul_id);
              setSessionKey(null);
              await refreshSouls(created.soul_id);
            }}
          />
        ) : null}
        <section className="panel souls-panel home-only">
          <div className="panel-head">
            <h2>Souls</h2>
            {allSoulGroups.length ? (
              <select
                className="soul-group-filter"
                value={soulGroupFilter}
                onChange={(event) => setSoulGroupFilter(event.target.value)}
                aria-label="Filter souls by group"
              >
                <option value="">All groups</option>
                {allSoulGroups.map((group) => (
                  <option key={group} value={group}>
                    {group}
                  </option>
                ))}
              </select>
            ) : null}
            <button
              className="ghost"
              onClick={() => {
                void (async () => {
                  try {
                    await refreshSouls(selectedSoulId, true);
                    await refreshChannels();
                    await refreshNanobotTools();
                    await refreshDisabledTools();
                    await refreshSkillRegistry();
                    toast.success("Souls refreshed");
                  } catch (cause) {
                    notifyError(cause);
                  }
                })();
              }}
              disabled={!!pending}
            >
              Refresh
            </button>
          </div>
          <div className="soul-list">
            {visibleSouls.map((soul) => (
              <a
                key={soul.soul_id}
                className={`soul-card ${soul.running ? "running" : "stopped"} ${selectedSoulId === soul.soul_id ? "active" : ""}`}
                href={getFocusHref(soul.soul_id)}
                aria-label={`${soul.soul_id}, ${soul.running ? "running" : "stopped"}`}
                title={`${soul.soul_id} · ${soul.running ? "Running" : "Stopped"}`}
                onClick={(event) => {
                  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
                    return;
                  }
                  event.preventDefault();
                  navigateToFocus(soul.soul_id);
                  setSelectedSoulId(soul.soul_id);
                  setActiveSubPath("");
                  setSessionKey(null);
                }}
              >
                <span className="soul-status-dot" aria-hidden="true" />
                <strong>{soul.soul_id}</strong>
              </a>
            ))}
            {!souls.length ? (
              <p className="muted">No souls configured yet.</p>
            ) : !visibleSouls.length ? (
              <p className="muted">No souls in group "{soulGroupFilter}".</p>
            ) : null}
          </div>

          <div className="create-box">
            <h3>Create soul</h3>
            <button
              onClick={() => {
                openCreateSoulDialog();
              }}
              disabled={!!pending}
            >
              New soul
            </button>
          </div>

        </section>

        <section className="panel sessions-panel soul-only">
          <div className="panel-head">
            <h2>Sessions</h2>
            {selectedSoul ? (
              <button
                className="ghost"
                onClick={() => {
                  void refreshSessions(selectedSoul.soul_id)
                    .then(() => {
                      toast.success("Sessions reloaded");
                    })
                    .catch((cause) => {
                      notifyError(cause);
                    });
                }}
                disabled={!!pending}
              >
                Reload
              </button>
            ) : null}
          </div>
          <>
              {sessionsTotal > 0 ? (
                <div className="session-toolbar">
                  <label className="session-toolbar-field">
                    <span>Sort</span>
                    <select
                      value={sessionSortOrder}
                      onChange={(event) => setSessionSortOrder(event.target.value === "asc" ? "asc" : "desc")}
                    >
                      <option value="desc">Newest first</option>
                      <option value="asc">Oldest first</option>
                    </select>
                  </label>
                  <label className="session-toolbar-field">
                    <span>Per page</span>
                    <select
                      value={sessionsPerPage}
                      onChange={(event) => setSessionsPerPage(Number(event.target.value))}
                    >
                      {[5, 10, 20, 50].map((size) => (
                        <option key={size} value={size}>{size}</option>
                      ))}
                    </select>
                  </label>
                </div>
              ) : null}
              <div className="session-list">
                {sessions.map((session) => (
                  <button key={session.key} className="session-card" onClick={() => void loadSession(session.key)}>
                    <strong>{session.key}</strong>
                    <span>updated {formatDate(session.updated_at)}</span>
                    {session.fork ? (
                      <span className="session-fork-tag">{describeFork(session.fork)}</span>
                    ) : null}
                    <code>{session.path}</code>
                  </button>
                ))}
                {sessionsTotal === 0 ? <p className="muted">No sessions found for this soul.</p> : null}
              </div>
              {sessionsTotal > sessionsPerPage ? (
                <div className="session-pager">
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => setSessionsPage((current) => Math.max(0, current - 1))}
                    disabled={clampedSessionsPage === 0}
                  >
                    ‹ Prev
                  </button>
                  <span className="muted">
                    Page {clampedSessionsPage + 1} of {sessionsTotalPages} · {sessionsTotal} total
                  </span>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => setSessionsPage((current) => Math.min(sessionsTotalPages - 1, current + 1))}
                    disabled={clampedSessionsPage >= sessionsTotalPages - 1}
                  >
                    Next ›
                  </button>
                </div>
              ) : null}

              <div className="create-box">
                <h3>Create session</h3>
                <label>
                  <span>Session key</span>
                  <input
                    value={createSessionKey}
                    onChange={(event) => setCreateSessionKey(event.target.value)}
                    placeholder="cli:direct"
                  />
                </label>
                <button onClick={() => void createSession()} disabled={!!pending || !selectedSoul}>
                  Open session
                </button>
              </div>
          </>
        </section>

        <section className="panel tools-panel home-only">
          <div className="panel-head">
            <h2>Registries & MCP servers</h2>
          </div>
          <div className="registry-launch-grid">
            <button
              type="button"
              className="registry-launch-card"
              onClick={() => setActiveRegistryDialog("skills")}
            >
              <span>Skill pools</span>
              <strong>{skillPoolCount}</strong>
            </button>
            <button
              type="button"
              className="registry-launch-card"
              onClick={() => setActiveRegistryDialog("cron")}
            >
              <span>Cron job registry</span>
              <strong>{cronRegistryCount}</strong>
            </button>
            <button
              type="button"
              className="registry-launch-card"
              onClick={() => setActiveRegistryDialog("mcp")}
            >
              <span>MCP servers</span>
              <strong>{mcpServerCount}</strong>
            </button>
            <button
              type="button"
              className="registry-launch-card"
              onClick={() => setActiveRegistryDialog("models")}
            >
              <span>Model presets</span>
              <strong>{modelPresets.length}</strong>
            </button>
            <button
              type="button"
              className="registry-launch-card"
              onClick={() => {
                setGlobalDisabledToolsDraft(globalDisabledTools);
                setActiveRegistryDialog("tools");
              }}
            >
              <span>Nanobot tools</span>
              <strong>{globalDisabledToolCount}</strong>
            </button>
          </div>
        </section>

        {!isSoulPage && activeRegistryDialog === "skills" ? (
          <SkillPoolsDialog
            pending={pending}
            skillPools={skillPools}
            skillPoolCount={skillPoolCount}
            isEditing={isEditingSkillRegistry}
            newSkillRegistryPath={newSkillRegistryPath}
            onClose={() => setActiveRegistryDialog(null)}
            onRefresh={() => void reloadSkillPools()}
            onToggleEdit={() => setIsEditingSkillRegistry((current) => !current)}
            onNewSkillRegistryPathChange={setNewSkillRegistryPath}
            onAddSkillRegistryEntry={() => void addSkillRegistryEntry()}
            onDeleteSkillRegistryEntry={(path) => void deleteSkillRegistryEntry(path)}
          />
        ) : null}

        {!isSoulPage && activeRegistryDialog === "cron" ? (
          <CronJobRegistryDialog
            pending={pending}
            cronJobRegistry={cronJobRegistry}
            cronRegistryCount={cronRegistryCount}
            isEditing={isEditingCronJobRegistry}
            draft={cronJobRegistryDraft}
            setDraft={setCronJobRegistryDraft}
            onClose={() => setActiveRegistryDialog(null)}
            onRefresh={() => {
              void refreshCronJobRegistry()
                .then(() => {
                  toast.success("Cron job registry refreshed");
                })
                .catch((cause) => {
                  notifyError(cause);
                });
            }}
            onToggleEdit={() => setIsEditingCronJobRegistry((current) => !current)}
            onAddEntry={() => void addCronJobRegistryEntry()}
            onDeleteEntry={(name) => void deleteCronJobRegistryEntry(name)}
            onMoveEntry={(name, direction) => void moveCronJobRegistryEntry(name, direction)}
          />
        ) : null}

        {!isSoulPage && activeRegistryDialog === "mcp" ? (
          <McpServersDialog
            pending={pending}
            mcpServers={mcpServers}
            mcpServerCount={mcpServerCount}
            selectedMcpServerName={selectedMcpServerName}
            createMcpServerName={createMcpServerName}
            mcpMode={mcpMode}
            mcpDraft={mcpDraft}
            createMcpDraft={createMcpDraft}
            setSelectedMcpServerName={setSelectedMcpServerName}
            setCreateMcpServerName={setCreateMcpServerName}
            setMcpMode={setMcpMode}
            setMcpDraft={setMcpDraft}
            setCreateMcpDraft={setCreateMcpDraft}
            onClose={() => setActiveRegistryDialog(null)}
            onReload={() => {
              void refreshMcpServers(selectedMcpServerName)
                .then(() => {
                  toast.success("MCP servers reloaded");
                })
                .catch((cause) => {
                  notifyError(cause);
                });
            }}
            onCreate={() => void createMcpServer()}
            onUpdate={() => void updateMcpServer()}
            onDelete={() => void deleteMcpServer()}
          />
        ) : null}

        {!isSoulPage && activeRegistryDialog === "models" ? (
          <ModelPresetsDialog
            modelPresets={modelPresets}
            onClose={() => setActiveRegistryDialog(null)}
            onChanged={refreshModelPresets}
          />
        ) : null}

        {!isSoulPage && activeRegistryDialog === "tools" ? (
          <div className="modal-backdrop">
            <section
              className="registry-modal registry-modal-wide"
              role="dialog"
              aria-modal="true"
              aria-labelledby="disabled-tools-title"
            >
              <div className="registry-modal-head">
                <button type="button" className="ghost" onClick={() => setActiveRegistryDialog(null)} disabled={!!pending}>
                  Close
                </button>
                <div>
                  <h2 id="disabled-tools-title">Nanobot tools</h2>
                  <p className="muted">{globalDisabledToolCount} globally disabled</p>
                </div>
                <div className="registry-modal-actions">
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => {
                      void (async () => {
                        try {
                          await refreshNanobotTools();
                          await refreshDisabledTools();
                          toast.success("Tool settings refreshed");
                        } catch (cause) {
                          notifyError(cause);
                        }
                      })();
                    }}
                    disabled={!!pending}
                  >
                    Refresh
                  </button>
                  {isEditingDisabledTools ? (
                    <div className="action-row">
                      <button
                        type="button"
                        className="ghost"
                        onClick={() => {
                          setGlobalDisabledToolsDraft(globalDisabledTools);
                          setIsEditingDisabledTools(false);
                        }}
                        disabled={!!pending}
                      >
                        Cancel
                      </button>
                      <button type="button" onClick={() => void saveDisabledTools(globalDisabledToolsDraft)} disabled={!!pending}>
                        Save
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => {
                        setGlobalDisabledToolsDraft(globalDisabledTools);
                        setIsEditingDisabledTools(true);
                      }}
                      disabled={!!pending}
                    >
                      Edit
                    </button>
                  )}
                </div>
              </div>
              <div className="registry-modal-body">
                {isEditingDisabledTools ? (
                  <div className="selection-grid tool-selection-grid">
                    {globalToolChoices.map((tool) => (
                      <label key={tool.name} className="check-tile tool-check-tile">
                        <input
                          type="checkbox"
                          checked={globalDisabledToolsDraft.includes(tool.name)}
                          onChange={(event) => {
                            setGlobalDisabledToolsDraft((current) => (
                              updateToolNameList(current, tool.name, event.target.checked)
                            ));
                          }}
                        />
                        <span className="tool-choice-body">
                          <strong>{tool.name}</strong>
                          {tool.description ? <small title={tool.description}>{tool.description}</small> : null}
                        </span>
                      </label>
                    ))}
                    {!globalToolChoices.length ? <p className="muted">No nanobot tools reported by the backend.</p> : null}
                    <p className="muted">Running souls must be restarted before this policy takes effect.</p>
                  </div>
                ) : (
                  <div className="override-grid">
                    <article className="override-card">
                      <span>Globally disabled tools</span>
                      <strong>{renderToolList(globalDisabledTools, "none")}</strong>
                    </article>
                  </div>
                )}
              </div>
            </section>
          </div>
        ) : null}

        <section className="panel details-panel soul-only">
          {soulError ? <section className="banner error">{soulError}</section> : null}
          <div className="panel-head">
            <h2>Selected soul</h2>
            {selectedSoul ? <code>{selectedSoul.soul_id}</code> : null}
          </div>
          {selectedSoul ? (
            <>
              <div className="action-row">
                <button onClick={() => void toggleSoulRunning()} disabled={!!pending}>
                  {selectedSoul.running ? "Stop" : "Start"}
                </button>
                <button
                  className="ghost"
                  onClick={() => {
                    navigateToFocus(selectedSoul.soul_id, null, "clone");
                    setActiveSubPath("clone");
                    setSessionKey(null);
                  }}
                  disabled={!!pending}
                >
                  Clone
                </button>
                <button className="danger" onClick={() => void deleteSoul()} disabled={!!pending}>
                  Delete
                </button>
              </div>

              <div className="soul-launch-grid">
                <button
                  type="button"
                  className="registry-launch-card soul-launch-card"
                  onClick={() => setActiveSoulDialog("configs")}
                >
                  <span>Configs</span>
                  <strong>{selectedSoul.overrides.autostart ? "" : "Manual"}</strong>
                </button>
                <button
                  type="button"
                  className="registry-launch-card soul-launch-card"
                  onClick={() => setActiveSoulDialog("skills")}
                >
                  <span>Skills</span>
                  <strong>{selectedSoulSkillCount}</strong>
                </button>
                <button
                  type="button"
                  className="registry-launch-card soul-launch-card"
                  onClick={() => setActiveSoulDialog("cron")}
                >
                  <span>Cron jobs</span>
                  <strong>{cronJobs === null ? "..." : selectedSoulCronJobCount}</strong>
                </button>
                <button
                  type="button"
                  className="registry-launch-card soul-launch-card"
                  onClick={() => setActiveSoulDialog("prompts")}
                >
                  <span>Prompt files</span>
                  <strong>{promptFiles.length ? selectedSoulPromptFileCount : "..."}</strong>
                </button>
              </div>

              {activeSoulDialog === "configs" ? createPortal(
                <div className="modal-backdrop">
                  <section
                    className="registry-modal registry-modal-wide"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="soul-configs-title"
                  >
                    <div className="registry-modal-head">
                      <button type="button" className="ghost" onClick={() => setActiveSoulDialog(null)} disabled={!!pending}>
                        Close
                      </button>
                      <div>
                        <h2 id="soul-configs-title">Configs</h2>
                        <p className="muted">{selectedSoul.soul_id}</p>
                      </div>
                      <div className="registry-modal-actions">
                    {isEditingSoul ? (
                      <div className="action-row">
                        <button
                          className="ghost"
                          onClick={() => {
                            setDraft(overridesToDraft(selectedSoul.overrides));
                            setIsEditingSoul(false);
                          }}
                          disabled={!!pending}
                        >
                          Cancel
                        </button>
                        <button onClick={() => void updateSoul()} disabled={!!pending}>
                          {selectedSoul.running ? "Save & Restart" : "Save"}
                        </button>
                      </div>
                    ) : (
                      <button
                        className="ghost"
                        onClick={() => {
                          setDraft(overridesToDraft(selectedSoul.overrides));
                          setIsEditingSoul(true);
                        }}
                        disabled={!!pending}
                      >
                        Edit
                      </button>
                    )}
                      </div>
                  </div>

                    <div className="registry-modal-body">
                  {isEditingSoul ? (
                    <div className="field-grid">
                      <label className="soul-description-field">
                        <span>Description</span>
                        <textarea
                          value={draft.description}
                          onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))}
                          placeholder="What this soul is for"
                          rows={4}
                        />
                      </label>
                      <SoulModelFields draft={draft} setDraft={setDraft} modelPresets={modelPresets} />
                      <label>
                        <span>Max tool iterations</span>
                        <input
                          type="number"
                          min="1"
                          step="1"
                          value={draft.max_tool_iterations}
                          onChange={(event) => setDraft((current) => ({ ...current, max_tool_iterations: event.target.value }))}
                          placeholder="inherits from base config"
                        />
                      </label>
                      <label>
                        <span>Timezone</span>
                        <input
                          value={draft.timezone}
                          onChange={(event) => setDraft((current) => ({ ...current, timezone: event.target.value }))}
                          placeholder="inherits from base config"
                        />
                      </label>
                      <label className="checkbox">
                        <input
                          type="checkbox"
                          checked={draft.include_timestamps}
                          onChange={(event) => setDraft((current) => ({ ...current, include_timestamps: event.target.checked }))}
                        />
                        <span>Include message timestamps</span>
                      </label>
                      <label className="checkbox">
                        <input
                          type="checkbox"
                          checked={draft.include_runtime_context}
                          onChange={(event) => setDraft((current) => ({ ...current, include_runtime_context: event.target.checked }))}
                        />
                        <span>Include runtime context</span>
                      </label>
                      <label className="checkbox">
                        <input
                          type="checkbox"
                          checked={draft.include_bundled_skills}
                          onChange={(event) => setDraft((current) => ({ ...current, include_bundled_skills: event.target.checked }))}
                        />
                        <span>Include bundled nanobot skills</span>
                      </label>
                      <label>
                        <span>Channels</span>
                        <input
                          value={draft.channels}
                          onChange={(event) => setDraft((current) => ({ ...current, channels: event.target.value }))}
                          placeholder="cli, telegram"
                        />
                      </label>
                      <label htmlFor="edit-soul-groups-input">
                        <span>Groups (display only)</span>
                        <GroupListEditor
                          inputId="edit-soul-groups-input"
                          value={draft.groups}
                          onChange={(next) => setDraft((current) => ({ ...current, groups: next }))}
                          suggestions={allSoulGroups}
                        />
                      </label>
                      <label>
                        <span>MCP servers</span>
                        <div className="selection-grid">
                          {mcpServers.map((server) => (
                            <label key={server.name} className="check-tile">
                              <input
                                type="checkbox"
                                checked={draft.mcp_servers.includes(server.name)}
                                onChange={(event) => {
                                  setDraft((current) => updateSoulMcpSelection(current, server.name, event.target.checked));
                                }}
                              />
                              <span>{server.name}</span>
                            </label>
                          ))}
                          {!mcpServers.length ? <p className="muted">No MCP server definitions available.</p> : null}
                        </div>
                      </label>
                      {draft.mcp_servers.length ? (
                        <div className="field-grid">
                          {draft.mcp_servers.map((serverName) => (
                            <label key={serverName}>
                              <span>MCP headers: {serverName}</span>
                              <textarea
                                value={draft.mcp_http_headers[serverName] ?? "{}"}
                                onChange={(event) => {
                                  const value = event.target.value;
                                  setDraft((current) => ({
                                    ...current,
                                    mcp_http_headers: {
                                      ...current.mcp_http_headers,
                                      [serverName]: value,
                                    },
                                  }));
                                }}
                                rows={6}
                                spellCheck={false}
                              />
                            </label>
                          ))}
                        </div>
                      ) : null}
                      <label className="tool-config-field">
                        <span>Nanobot tool policy</span>
                        <div className="selection-grid tool-selection-grid">
                          {draftToolChoices.map((tool) => (
                            <ToolPolicyTile
                              key={tool.name}
                              name={tool.name}
                              description={tool.description}
                              state={getToolPolicyState(draft.enabled_tools, draft.disabled_tools, tool.name)}
                              globallyDisabled={globalDisabledTools.includes(tool.name)}
                              onChange={(state) => setDraft((current) => updateDraftToolPolicy(current, tool.name, state))}
                            />
                          ))}
                          {!draftToolChoices.length ? <p className="muted">No nanobot tools reported by the backend.</p> : null}
                        </div>
                      </label>
                      <label className="checkbox">
                        <input
                          type="checkbox"
                          checked={draft.autostart}
                          onChange={(event) => setDraft((current) => ({ ...current, autostart: event.target.checked }))}
                        />
                        <span>Autostart on server boot</span>
                      </label>
                    </div>
                  ) : (
                    <div className="override-grid">
                      <article className="override-card soul-description-override">
                        <span>Description</span>
                        <strong>{selectedSoul.overrides.description || "No description"}</strong>
                      </article>
                      <article className="override-card">
                        <span>Workspace</span>
                        <strong>{selectedSoul.workspace}</strong>
                      </article>
                      <article className="override-card">
                        <span>Model preset</span>
                        <strong>{renderOverrideValue(selectedSoul.overrides.model_preset)}</strong>
                      </article>
                      <article className="override-card">
                        <span>Model</span>
                        <strong>{renderOverrideValue(selectedSoul.overrides.model)}</strong>
                      </article>
                      <article className="override-card">
                        <span>Provider</span>
                        <strong>{renderOverrideValue(selectedSoul.overrides.provider)}</strong>
                      </article>
                      <article className="override-card">
                        <span>Reasoning effort</span>
                        <strong>{renderOverrideValue(selectedSoul.overrides.reasoning_effort)}</strong>
                      </article>
                      <article className="override-card">
                        <span>Temperature</span>
                        <strong>{renderOverrideValue(selectedSoul.overrides.temperature)}</strong>
                      </article>
                      <article className="override-card">
                        <span>Max tokens</span>
                        <strong>{renderOverrideValue(selectedSoul.overrides.max_tokens)}</strong>
                      </article>
                      <article className="override-card">
                        <span>Context window tokens</span>
                        <strong>{renderOverrideValue(selectedSoul.overrides.context_window_tokens)}</strong>
                      </article>
                      <article className="override-card">
                        <span>Max tool iterations</span>
                        <strong>{renderOverrideValue(selectedSoul.overrides.max_tool_iterations)}</strong>
                      </article>
                      <article className="override-card">
                        <span>Timezone</span>
                        <strong>{renderOverrideValue(selectedSoul.overrides.timezone)}</strong>
                      </article>
                      <article className="override-card">
                        <span>Message timestamps</span>
                        <strong>{(selectedSoul.overrides.include_timestamps ?? true) ? "Included" : "Excluded"}</strong>
                      </article>
                      <article className="override-card">
                        <span>Runtime context</span>
                        <strong>{(selectedSoul.overrides.include_runtime_context ?? true) ? "Included" : "Excluded"}</strong>
                      </article>
                      <article className="override-card">
                        <span>Bundled skills</span>
                        <strong>{(selectedSoul.overrides.include_bundled_skills ?? false) ? "Included" : "Excluded"}</strong>
                      </article>
                      <article className="override-card">
                        <span>Channels</span>
                        <strong>{renderEnabledList(selectedSoul.overrides.channels)}</strong>
                      </article>
                      <article className="override-card">
                        <span>Groups</span>
                        <strong>{renderEnabledList(selectedSoul.overrides.groups ?? [])}</strong>
                      </article>
                      <article className="override-card">
                        <span>Enabled MCP servers</span>
                        <strong>{renderEnabledList(selectedSoul.overrides.mcp_servers)}</strong>
                      </article>
                      <article className="override-card">
                        <span>MCP headers</span>
                        <strong>{renderHeaderOverrideSummary(selectedSoul.overrides.mcp_http_headers ?? {})}</strong>
                      </article>
                      <article className="override-card">
                        <span>Tools enabled over global policy</span>
                        <strong>{renderToolList(selectedSoul.overrides.enabled_tools ?? [], "none")}</strong>
                      </article>
                      <article className="override-card">
                        <span>Additionally disabled tools</span>
                        <strong>{renderToolList(selectedSoul.overrides.disabled_tools ?? [], "none")}</strong>
                      </article>
                      <article className="override-card">
                        <span>Autostart</span>
                        <strong>{renderOverrideValue(selectedSoul.overrides.autostart)}</strong>
                      </article>
                    </div>
                  )}
                    </div>
                  </section>
                </div>,
                document.body,
              ) : null}

              {activeSoulDialog === "skills" ? createPortal(
                <div className="modal-backdrop">
                  <section
                    className="registry-modal registry-modal-wide"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="soul-skills-title"
                  >
                    <div className="registry-modal-head">
                      <button type="button" className="ghost" onClick={() => setActiveSoulDialog(null)} disabled={!!pending}>
                        Close
                      </button>
                      <div>
                        <h2 id="soul-skills-title">Skills</h2>
                        <p className="muted">{selectedSoulSkillCount} skill{selectedSoulSkillCount === 1 ? "" : "s"}</p>
                      </div>
                    </div>
                    <div className="registry-modal-body">
                      {selectedSoul.skills.length ? (
                        <div className="skill-list">
                          {selectedSoul.skills.map((skill) => (
                            <details key={skill.path} className="skill-entry-details">
                              <summary className="skill-entry-summary">
                                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                                  <strong>{skill.name}</strong>
                                  <span className={`pill ${skill.link_target ? "live" : "idle"}`}>
                                    {skill.link_target ? "soft link" : "copy"}
                                  </span>
                                  {formatSkillTextStats(skill).length ? (
                                    <span className="skill-text-stats">{formatSkillTextStats(skill).join(" / ")}</span>
                                  ) : null}
                                  <button
                                    type="button"
                                    className="ghost skill-delete-button"
                                    onClick={(event) => {
                                      event.preventDefault();
                                      void deleteSoulSkill(skill.name);
                                    }}
                                    disabled={!!pending}
                                  >
                                    Delete
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  className="ghost skill-path-button"
                                  title={`Copy ${skill.path}`}
                                  onClick={(event) => {
                                    event.preventDefault();
                                    void copyToClipboard(skill.path).then(() => {
                                      toast.success(`Copied ${skill.name} path`);
                                    });
                                  }}
                                >
                                  <code>{skill.path}</code>
                                </button>
                              </summary>
                              {skill.description ? (
                                <p className="muted skill-entry-desc">{skill.description}</p>
                              ) : null}
                              {skill.link_target ? (
                                <p className="muted skill-entry-target">
                                  soft link → <code>{skill.link_target}</code>
                                </p>
                              ) : null}
                              <div className="skill-content">
                                <MarkdownMessage content={skill.content} />
                              </div>
                            </details>
                          ))}
                        </div>
                      ) : (
                        <p className="muted">No skills are attached to this soul.</p>
                      )}
                      <div className="skill-add-form">
                        <select
                          value={addSkillSelection}
                          onChange={(event) => setAddSkillSelection(event.target.value)}
                          disabled={!skillPools.some((pool) => pool.skills.length) || !!pending}
                        >
                          <option value="">
                            {skillPools.some((pool) => pool.skills.length)
                              ? "Add from pools…"
                              : "No skills loaded"}
                          </option>
                          {skillPools.map((pool) => (
                            pool.skills.length ? (
                              <optgroup key={pool.path} label={pool.path}>
                                {pool.skills.map((skill) => (
                                  <option key={skill.skill_path} value={skill.skill_path}>
                                    {skill.name} ({skill.relative_path})
                                  </option>
                                ))}
                              </optgroup>
                            ) : null
                          ))}
                        </select>
                        {addSkillSelection ? (
                          <input
                            value={addSkillTargetName}
                            onChange={(event) => setAddSkillTargetName(event.target.value)}
                            placeholder="rename (optional)"
                            disabled={!!pending}
                          />
                        ) : null}
                        {addSkillSelection ? (
                          <fieldset className="registry-mode" disabled={!!pending}>
                            <legend>Mode</legend>
                            <label className="registry-mode-option">
                              <input
                                type="radio"
                                name="add-skill-mode"
                                value="symlink"
                                checked={addSkillMode === "symlink"}
                                onChange={() => setAddSkillMode("symlink")}
                              />
                              <span><strong>Soft link</strong> &mdash; track the pool source live</span>
                            </label>
                            <label className="registry-mode-option">
                              <input
                                type="radio"
                                name="add-skill-mode"
                                value="copy"
                                checked={addSkillMode === "copy"}
                                onChange={() => setAddSkillMode("copy")}
                              />
                              <span><strong>Copy</strong> &mdash; soul-specific writable copy</span>
                            </label>
                          </fieldset>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => void addSoulSkill()}
                          disabled={!addSkillSelection || !!pending}
                        >
                          Add skill
                        </button>
                      </div>
                    </div>
                  </section>
                </div>,
                document.body,
              ) : null}

              {activeSoulDialog === "cron" ? createPortal(
                <div className="modal-backdrop">
                  <section
                    className="registry-modal registry-modal-wide"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="soul-cron-title"
                  >
                    <div className="registry-modal-head">
                      <button type="button" className="ghost" onClick={() => setActiveSoulDialog(null)} disabled={!!pending}>
                        Close
                      </button>
                      <div>
                        <h2 id="soul-cron-title">Cron jobs</h2>
                        <p className="muted">{cronJobs === null ? "Loading" : `${selectedSoulCronJobCount} total`}</p>
                      </div>
	                      <div className="registry-modal-actions">
	                    <div className="action-row">
                      <button
                        type="button"
                        className="ghost"
                        onClick={() => {
                          setCronJobCreateDraft({
                            ...EMPTY_CRON_CREATE_DRAFT,
                            tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
                          });
                          setIsCreatingCronJob(true);
                        }}
                        disabled={!!pending || !selectedSoul || isCreatingCronJob}
                      >
                        New job
                      </button>
	                      <label className="check-tile cron-filter-toggle">
	                        <input
	                          type="checkbox"
                          checked={showOnlySelectedSessionCronJobs}
                          onChange={(event) => {
                            setShowOnlySelectedSessionCronJobs(event.target.checked);
                          }}
                        />
                        <span>Only selected session</span>
                      </label>
                      <button
                        className="ghost"
                        onClick={() => {
                          if (!selectedSoul) {
                            return;
                          }
                          void refreshCronJobs(selectedSoul.soul_id)
                            .then(() => {
                              toast.success("Cron jobs refreshed");
                            })
                            .catch((cause) => {
                              notifyError(cause);
                            });
                        }}
                        disabled={!!pending || !selectedSoul}
                      >
                        Refresh
                      </button>
	                    </div>
	                  </div>
                    </div>
                    <div className="registry-modal-body">

	                  {visibleCronJobs === null ? (
                    <p className="muted">Loading cron jobs…</p>
                  ) : visibleCronJobs.length ? (
                    <div className="session-list">
                      {visibleCronJobs.map((job) => (
                        <article key={job.id} className="session-card cron-job-card">
                          {editingCronJobId === job.id ? (
                            <div className="details-stack" style={{ gap: "0.5rem", marginTop: 0 }}>
                              <label>
                                <span>Name</span>
                                <input
                                  value={cronJobEditDraft.name}
                                  onChange={(e) => setCronJobEditDraft((d) => ({ ...d, name: e.target.value }))}
                                  disabled={!!pending}
                                />
                              </label>
                              <label>
                                <span>Schedule type</span>
                                <select
                                  value={cronJobEditDraft.schedule_kind}
                                  onChange={(e) => setCronJobEditDraft((d) => ({ ...d, schedule_kind: e.target.value as "every" | "cron" }))}
                                  disabled={!!pending}
                                >
                                  <option value="cron">cron expression</option>
                                  <option value="every">every N seconds</option>
                                </select>
                              </label>
                              {cronJobEditDraft.schedule_kind === "cron" ? (
                                <>
                                  <label>
                                    <span>Cron expression</span>
                                    <input
                                      value={cronJobEditDraft.cron_expr}
                                      onChange={(e) => setCronJobEditDraft((d) => ({ ...d, cron_expr: e.target.value }))}
                                      placeholder="0 9 * * *"
                                      disabled={!!pending}
                                    />
                                  </label>
                                  <label>
                                    <span>Timezone</span>
                                    <input
                                      value={cronJobEditDraft.tz}
                                      onChange={(e) => setCronJobEditDraft((d) => ({ ...d, tz: e.target.value }))}
                                      placeholder="UTC"
                                      disabled={!!pending}
                                    />
                                  </label>
                                </>
                              ) : (
                                <label>
                                  <span>Every (seconds)</span>
                                  <input
                                    type="number"
                                    value={cronJobEditDraft.every_seconds}
                                    onChange={(e) => setCronJobEditDraft((d) => ({ ...d, every_seconds: e.target.value }))}
                                    placeholder="3600"
                                    disabled={!!pending}
                                  />
                                </label>
                              )}
                              <label>
                                <span>Message</span>
                                <input
                                  value={cronJobEditDraft.message}
                                  onChange={(e) => setCronJobEditDraft((d) => ({ ...d, message: e.target.value }))}
                                  disabled={!!pending}
                                />
                              </label>
                              <label>
                                <span>Origin channel</span>
                                <input
                                  value={cronJobEditDraft.origin_channel}
                                  onChange={(e) => setCronJobEditDraft((d) => ({ ...d, origin_channel: e.target.value }))}
                                  placeholder="(optional)"
                                  disabled={!!pending}
                                />
                              </label>
                              <label>
                                <span>Origin chat ID</span>
                                <input
                                  value={cronJobEditDraft.origin_chat_id}
                                  onChange={(e) => setCronJobEditDraft((d) => ({ ...d, origin_chat_id: e.target.value }))}
                                  placeholder="(optional, channel-local id)"
                                  disabled={!!pending}
                                />
                              </label>
                              <label>
                                <span>Session key</span>
                                <input
                                  value={cronJobEditDraft.session_key}
                                  onChange={(e) => setCronJobEditDraft((d) => ({ ...d, session_key: e.target.value }))}
                                  placeholder="(optional, e.g. cli:direct)"
                                  disabled={!!pending}
                                />
                              </label>
                              <label>
                                <span>Recurring session key format</span>
                                <input
                                  value={cronJobEditDraft.recurring_session_key_format}
                                  onChange={(e) => setCronJobEditDraft((d) => ({
                                    ...d,
                                    recurring_session_key_format: e.target.value,
                                  }))}
                                  placeholder="%Y-%m-%d"
                                  disabled={!!pending}
                                />
                              </label>
                              <div style={{ display: "flex", gap: "1.2rem", flexWrap: "wrap" }}>
                                <label style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
                                  <input
                                    type="checkbox"
                                    checked={cronJobEditDraft.enabled}
                                    onChange={(e) => setCronJobEditDraft((d) => ({ ...d, enabled: e.target.checked }))}
                                    disabled={!!pending}
                                  />
                                  Enabled
                                </label>
                                <label style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
                                  <input
                                    type="checkbox"
                                    checked={cronJobEditDraft.delete_after_run}
                                    onChange={(e) => setCronJobEditDraft((d) => ({ ...d, delete_after_run: e.target.checked }))}
                                    disabled={!!pending}
                                  />
                                  Delete after run
                                </label>
                              </div>
                              <div className="app-links-editor-row">
                                <button
                                  type="button"
                                  onClick={() => void updateSoulCronJob(job.id)}
                                  disabled={!!pending}
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  className="ghost"
                                  onClick={() => setEditingCronJobId(null)}
                                  disabled={!!pending}
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <div className="cron-job-meta-row">
                                <strong>{job.name}</strong>
                                <span>{formatCronSchedule(job.schedule)}</span>
                              </div>
                              <div className="cron-job-meta-row">
                                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                                  <code>{job.session_key || "no session"}</code>
                                  {job.recurring_session_key_format ? (
                                    <span className="pill live">session fmt: {job.recurring_session_key_format}</span>
                                  ) : null}
                                </div>
                                <div style={{ display: "flex", gap: "0.5rem" }}>
                                  <button
                                    type="button"
                                    className="ghost"
                                    onClick={() => startEditCronJob(job)}
                                    disabled={!!pending}
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    className="ghost"
                                    onClick={() => void deleteSoulCronJob(job.id)}
                                    disabled={!!pending}
                                  >
                                    Remove
                                  </button>
                                </div>
                              </div>
                              <div className="cron-job-meta-row">
                                <span>
                                  {job.enabled ? "enabled" : "disabled"}
                                  {job.state.last_status ? ` · last ${job.state.last_status}` : ""}
                                </span>
                                <span>next {formatTimestampMs(job.state.next_run_at_ms)}</span>
                              </div>
                              <p>{job.message}</p>
                            </>
                          )}
                        </article>
                      ))}
                    </div>
                  ) : (
                    <p className="muted">
                      {showOnlySelectedSessionCronJobs && sessionKey
                        ? "No cron jobs found for the selected session."
                        : "No cron jobs found for this soul."}
                    </p>
                  )}
                  {cronJobRegistry.length > 0 ? (
                    <div className="create-box" style={{ marginTop: "0.75rem" }}>
                      <h4>Add from registry</h4>
                      <div className="app-links-editor-row">
                        <select
                          value={addCronJobRegistrySelection}
                          onChange={(e) => setAddCronJobRegistrySelection(e.target.value)}
                          disabled={!!pending}
                        >
                          <option value="">Add from registry…</option>
                          {cronJobRegistry.map((entry) => (
                            <option key={entry.name} value={entry.name}>
                              {entry.label ?? entry.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => void addSoulCronJobsFromRegistry()}
                          disabled={!!pending || !addCronJobRegistrySelection}
                        >
                          Add
                        </button>
                      </div>
                    </div>
                  ) : null}

		                  {isCreatingCronJob ? (
                    <div className="create-box" style={{ marginTop: "0.75rem" }}>
                      <div className="panel-head">
                        <h4 style={{ margin: 0 }}>New cron job</h4>
                        <button
                          type="button"
                          className="ghost"
                          onClick={() => setIsCreatingCronJob(false)}
                          disabled={!!pending}
                        >
                          Cancel
                        </button>
                      </div>
	                      <div className="details-stack" style={{ gap: "0.5rem" }}>
	                        <label>
	                          <span>Name</span>
                          <input
                            value={cronJobCreateDraft.name}
                            onChange={(e) => setCronJobCreateDraft((d) => ({ ...d, name: e.target.value }))}
                            placeholder="hourly-check"
                            disabled={!!pending}
                          />
                        </label>
                        <label>
                          <span>Schedule type</span>
                          <select
                            value={cronJobCreateDraft.schedule_kind}
                            onChange={(e) =>
                              setCronJobCreateDraft((d) => ({
                                ...d,
                                schedule_kind: e.target.value as "every" | "cron",
                              }))
                            }
                            disabled={!!pending}
                          >
                            <option value="cron">cron expression</option>
                            <option value="every">every N seconds</option>
                          </select>
                        </label>
                        {cronJobCreateDraft.schedule_kind === "cron" ? (
                          <>
                            <label>
                              <span>Cron expression</span>
                              <input
                                value={cronJobCreateDraft.cron_expr}
                                onChange={(e) => setCronJobCreateDraft((d) => ({ ...d, cron_expr: e.target.value }))}
                                placeholder="0 9 * * *"
                                disabled={!!pending}
                              />
                            </label>
                            <label>
                              <span>Timezone</span>
                              <input
                                value={cronJobCreateDraft.tz}
                                onChange={(e) => setCronJobCreateDraft((d) => ({ ...d, tz: e.target.value }))}
                                placeholder="UTC"
                                disabled={!!pending}
                              />
                            </label>
                          </>
                        ) : (
                          <label>
                            <span>Every (seconds)</span>
                            <input
                              type="number"
                              value={cronJobCreateDraft.every_seconds}
                              onChange={(e) => setCronJobCreateDraft((d) => ({ ...d, every_seconds: e.target.value }))}
                              placeholder="3600"
                              disabled={!!pending}
                            />
                          </label>
                        )}
                        <label>
                          <span>Message</span>
                          <input
                            value={cronJobCreateDraft.message}
                            onChange={(e) => setCronJobCreateDraft((d) => ({ ...d, message: e.target.value }))}
                            placeholder="Run the hourly summary"
                            disabled={!!pending}
                          />
                        </label>
                        <label>
                          <span>Origin channel</span>
                          <input
                            value={cronJobCreateDraft.origin_channel}
                            onChange={(e) => setCronJobCreateDraft((d) => ({ ...d, origin_channel: e.target.value }))}
                            placeholder="(optional)"
                            disabled={!!pending}
                          />
                        </label>
                        <label>
                          <span>Origin chat ID</span>
                          <input
                            value={cronJobCreateDraft.origin_chat_id}
                            onChange={(e) => setCronJobCreateDraft((d) => ({ ...d, origin_chat_id: e.target.value }))}
                            placeholder="(optional, channel-local id)"
                            disabled={!!pending}
                          />
                        </label>
                        <label>
                          <span>Session key</span>
                          <input
                            value={cronJobCreateDraft.session_key}
                            onChange={(e) => setCronJobCreateDraft((d) => ({ ...d, session_key: e.target.value }))}
                            placeholder="(optional, e.g. cli:direct)"
                            disabled={!!pending}
                          />
                        </label>
                        <label>
                          <span>Recurring session key format</span>
                          <input
                            value={cronJobCreateDraft.recurring_session_key_format}
                            onChange={(e) =>
                              setCronJobCreateDraft((d) => ({
                                ...d,
                                recurring_session_key_format: e.target.value,
                              }))
                            }
                            placeholder="%Y-%m-%d"
                            disabled={!!pending}
                          />
                        </label>
                        <div style={{ display: "flex", gap: "1.2rem", flexWrap: "wrap" }}>
                          <label style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
                            <input
                              type="checkbox"
                              checked={cronJobCreateDraft.delete_after_run}
                              onChange={(e) => setCronJobCreateDraft((d) => ({ ...d, delete_after_run: e.target.checked }))}
                              disabled={!!pending}
                            />
                            Delete after run
                          </label>
                        </div>
                        <button
                          type="button"
                          onClick={() => void createSoulCronJob()}
                          disabled={!!pending}
                        >
	                          Schedule
	                        </button>
	                      </div>
		                  </div>
                    ) : null}
                    </div>
                  </section>
                </div>,
                document.body,
              ) : null}

              {activeSoulDialog === "prompts" ? createPortal(
                <div className="modal-backdrop">
                  <section
                    className="registry-modal registry-modal-wide"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="soul-prompts-title"
                  >
                    <div className="registry-modal-head">
                      <button type="button" className="ghost" onClick={() => setActiveSoulDialog(null)} disabled={!!pending}>
                        Close
                      </button>
                      <div>
                        <h2 id="soul-prompts-title">Prompt files</h2>
                        <p className="muted">
                          {promptFiles.length ? `${selectedSoulPromptFileCount} present` : "Loading"}
                        </p>
                      </div>
                      <div className="registry-modal-actions">
                      <button
                        className="ghost"
                        onClick={() => {
                          if (!selectedSoul) {
                            return;
                          }
                          void refreshPromptFiles(selectedSoul.soul_id, true)
                            .then(() => {
                              toast.success("Prompt files refreshed");
                            })
                            .catch((cause) => {
                              notifyError(cause);
                            });
                        }}
                        disabled={!!pending || !selectedSoul}
                      >
                        Refresh
                      </button>
                      {isEditingPromptFiles ? (
                        <>
                          <button
                            className="ghost"
                            onClick={() => {
                              setPromptDraft(promptFilesToDraft(promptFiles));
                              setPromptSelection(promptFilesToSelection());
                              setIsEditingPromptFiles(false);
                            }}
                            disabled={!!pending}
                          >
                            Cancel
                          </button>
                          <button
                            onClick={() => void updatePromptFiles()}
                            disabled={!!pending || !promptFiles.length || !SOUL_PROMPT_FILE_NAMES.some((name) => promptSelection[name])}
                          >
                            {selectedSoul.running ? "Save & Restart" : "Save"}
                          </button>
                        </>
                      ) : (
                        <button
                          className="ghost"
                          onClick={() => {
                            setPromptDraft(promptFilesToDraft(promptFiles));
                            setPromptSelection(promptFilesToSelection());
                            setIsEditingPromptFiles(true);
                          }}
                          disabled={!!pending || !promptFiles.length}
                        >
                          Edit
                        </button>
                      )}
                    </div>
                  </div>

                    <div className="registry-modal-body">
                  <div className="md-file-list">
                    {promptFiles.length ? (
                      SOUL_PROMPT_FILE_NAMES.map((name) => {
                        const file = promptFiles.find((item) => item.name === name);
                        const exists = file?.exists ?? false;
                        const content = isEditingPromptFiles ? promptDraft[name] : (file?.content ?? "");
                        const selected = promptSelection[name];
                        const path = `${selectedSoul.workspace.replace(/[\\/]+$/, "")}/${name}`;
                        const toggleSelection = () => {
                          setPromptSelection((current) => ({
                            ...current,
                            [name]: !current[name],
                          }));
                        };
                        return (
                          <details key={name} className="md-file" open={isEditingPromptFiles ? selected : undefined}>
                            <summary
                              onClick={
                                isEditingPromptFiles
                                  ? (event) => {
                                      event.preventDefault();
                                      toggleSelection();
                                    }
                                  : undefined
                              }
                            >
                              <span className={`md-file-title ${isEditingPromptFiles ? "editable" : ""}`}>
                                {isEditingPromptFiles ? (
                                  <input
                                    type="checkbox"
                                    checked={selected}
                                    onChange={() => {
                                      toggleSelection();
                                    }}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                    }}
                                  />
                                ) : null}
                                <span>{name}</span>
                              </span>
                              <button
                                type="button"
                                className="ghost skill-path-button prompt-file-path-button"
                                title={`Copy ${path}`}
                                onClick={(event) => {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  void copyToClipboard(path).then(() => {
                                    toast.success(`Copied ${name} path`);
                                  });
                                }}
                              >
                                <code>{path}</code>
                              </button>
                              <span className={`pill ${exists ? "live" : "idle"}`}>{exists ? "present" : "missing"}</span>
                            </summary>
                            {isEditingPromptFiles && selected ? (
                              <label>
                                <span>{name}</span>
                                <textarea
                                  value={content}
                                  onChange={(event) =>
                                    setPromptDraft((current) => ({
                                      ...current,
                                      [name]: event.target.value,
                                    }))
                                  }
                                  placeholder={`Enter ${name} content`}
                                />
                              </label>
                            ) : isEditingPromptFiles ? (
                              <p className="muted">Enable this file to edit and include it in the save payload.</p>
                            ) : exists ? (
                              <MarkdownMessage content={content} />
                            ) : (
                              <p className="muted">This file does not exist yet.</p>
                            )}
                          </details>
                        );
                      })
                    ) : (
                      <p className="muted">Loading prompt files…</p>
                    )}
                  </div>
                    </div>
                  </section>
                </div>,
                document.body,
              ) : null}
            </>
          ) : (
            <p className="muted">Select a soul to inspect or create one from the Souls panel.</p>
          )}
        </section>

        {sessionKey ? (
        <section className="panel chat-panel soul-only">
          <div className="panel-head">
            <h2>Live chat</h2>
            <div className="chat-meta">
              <span className={`pill chat-status-pill ${socketState === "open" ? "live" : "idle"}`}>
                {socketState === "open" ? "open" : socketState}
              </span>
              {selectedSoul?.running && socketState === "closed" ? (
                <button
                  type="button"
                  className="ghost chat-reconnect-button"
                  onClick={() => setSocketEpoch((current) => current + 1)}
                >
                  Reconnect
                </button>
              ) : null}
              <code>{sessionKey}</code>
              {activeSessionFork ? (
                <button
                  type="button"
                  className="session-fork-pill"
                  title={`Open ${activeSessionFork.parent_session_key}`}
                  onClick={() => void loadSession(activeSessionFork.parent_session_key)}
                  disabled={!!pending}
                >
                  {describeFork(activeSessionFork)}
                </button>
              ) : null}
              <button
                type="button"
                className="danger session-delete-button"
                aria-label={`Delete session ${sessionKey}`}
                title={`Delete session ${sessionKey}`}
                onClick={() => void deleteSession(sessionKey)}
                disabled={!!pending}
              >
                Delete
              </button>
            </div>
          </div>

          <article className="finalized-box" ref={conversationBoxRef}>
            <div className="panel-head">
              <h3>Message history</h3>
              {sessionDetail ? (
                <span className="muted">
                  last consolidated {sessionDetail.last_consolidated} · showing {sessionDetail.history_start}-{sessionDetail.history_end} of{" "}
                  {sessionDetail.total_messages}
                </span>
              ) : null}
            </div>
            <div className="message-list">
              {canLoadOlderMessages ? (
                <div className="message-history-actions">
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => {
                      void loadOlderMessages();
                    }}
                    disabled={olderMessagesPending}
                  >
                    {olderMessagesPending ? "Loading..." : "Load previous consolidation"}
                  </button>
                </div>
              ) : null}
              {chatHistory.map((message, index) => {
                const role = typeof message.role === "string" ? message.role : "unknown";
                const toolCallId = typeof message.tool_call_id === "string" ? message.tool_call_id : null;
                const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : null;
                const content = "content" in message ? message.content : null;
                const reasoning = getMessageReasoning(message);
                const renderedContent = renderContent(content) || "(empty)";
                const timestamp = typeof message.timestamp === "string" ? message.timestamp : null;
                const messageTime = timestamp ? formatMessageTime(timestamp) : "";
                const historyIndex = typeof message.history_index === "number" ? message.history_index : index;
                const forkIndex = typeof message.history_index === "number" ? message.history_index : null;
                const nextRole = chatHistory[index + 1]?.role;
                // A branch has to open on a finished turn, so it can only be cut
                // after a reply that made no tool calls and was answered by the
                // user next (or ended the session).
                const isForkPoint = role === "assistant"
                  && !toolCalls?.length
                  && forkIndex !== null
                  && (nextRole === undefined || nextRole === "user");
                return (
                <div key={`history-${historyIndex}`} className="message-card">
                  <div className="message-head">
                    <strong>{role}</strong>
                    <div className="message-head-actions">
                      {toolCallId ? <code>{toolCallId}</code> : null}
                      {timestamp && messageTime ? (
                        <time className="message-time" dateTime={timestamp} title={formatDate(timestamp)}>
                          {messageTime}
                        </time>
                      ) : null}
                      {role === "assistant" ? (
                        <button
                          type="button"
                          className="ghost message-copy-button"
                          onClick={() => {
                            void copyToClipboard(renderedContent).then(() => {
                              toast.success("Copied response");
                            }).catch((cause) => {
                              notifyError(cause);
                            });
                          }}
                        >
                          Copy
                        </button>
                      ) : null}
                      {isForkPoint && forkIndex !== null ? (
                        <button
                          type="button"
                          className="ghost message-fork-button"
                          aria-label="Fork from this reply"
                          title={
                            canForkSession
                              ? `Branch into a new session ending with this reply (${forkIndex + 1} messages)`
                              : "Wait for this turn to finish"
                          }
                          onClick={() => openForkDialog(forkIndex + 1, forkPointPreview(renderedContent))}
                          disabled={!canForkSession}
                        >
                          Fork
                        </button>
                      ) : null}
                    </div>
                  </div>
                  {reasoning ? (
                    <details>
                      <summary>Reasoning</summary>
                      <pre>{reasoning}</pre>
                    </details>
                  ) : null}
                  {toolCalls ? <ToolCallsDetails toolCalls={toolCalls} /> : null}
                  {role === "tool" ? (
                    <ToolResultDetails content={content} />
                  ) : role === "assistant" ? (
                    <MarkdownMessage content={renderedContent} />
                  ) : (
                    <pre>{renderedContent}</pre>
                  )}
                </div>
                );
              })}
              {transcript.pending.map((message) => (
                <div key={message.id} className="message-card pending">
                  <div className="message-head">
                    <strong>user</strong>
                    <div className="message-head-actions">
                      <time className="message-time" dateTime={message.sentAt} title={formatDate(message.sentAt)}>
                        {formatMessageTime(message.sentAt)}
                      </time>
                      <span className="muted">sending</span>
                    </div>
                  </div>
                  <pre>{message.content}</pre>
                </div>
              ))}
              {isAwaitingResponse ? (
                <div className="message-card streaming" aria-live="polite">
                  <div className="message-head">
                    <strong>assistant</strong>
                    <span className="muted">working</span>
                  </div>
                  <span className="chat-typing" aria-label="Waiting for the soul to reply">
                    <i /><i /><i />
                  </span>
                </div>
              ) : null}
              {hasStreamingTurn ? (
                <div className="message-card streaming">
                  <div className="message-head">
                    <strong>assistant</strong>
                    <div className="message-head-actions">
                      <span className="muted">streaming</span>
                      <button
                        type="button"
                        className="ghost message-copy-button"
                        onClick={() => {
                          void copyToClipboard(transcript.answer).then(() => {
                            toast.success("Copied response");
                          }).catch((cause) => {
                            notifyError(cause);
                          });
                        }}
                        disabled={!transcript.answer}
                      >
                        Copy
                      </button>
                    </div>
                  </div>
                  {transcript.reasoning ? (
                    <details>
                      <summary>Reasoning</summary>
                      <pre>{transcript.reasoning}</pre>
                    </details>
                  ) : null}
                  <StreamingTools events={transcript.tools} hints={transcript.toolHints} />
                  {transcript.answer ? (
                    <MarkdownMessage content={transcript.answer} />
                  ) : (
                    !transcript.tools.length && !transcript.toolHints.length ? <span className="chat-typing" aria-label="Waiting for the first token">
                      <i /><i /><i />
                    </span> : null
                  )}
                </div>
              ) : null}
              {!chatHistory.length && !transcript.pending.length && !hasStreamingTurn ? (
                <p className="muted">No messages yet — send a prompt below to start this session.</p>
              ) : null}
            </div>
          </article>

          <form className="chat-form" onSubmit={(event) => void submitChat(event)}>
            {isChatPinnedToBottom ? null : (
              <button
                type="button"
                className={`ghost chat-jump-button ${isTurnInFlight ? "has-new" : ""}`}
                onClick={jumpToChatEnd}
              >
                <span className="chat-jump-icon" aria-hidden="true">↓</span>
                {isTurnInFlight ? "Follow reply" : "Jump to end"}
              </button>
            )}
            <textarea
              ref={chatInputRef}
              value={chatInput}
              onChange={(event) => setChatInput(event.target.value)}
              onKeyDown={handleChatInputKeyDown}
              onFocus={handleChatInputFocus}
              rows={1}
              placeholder={chatPlaceholder}
              aria-label={`Message this soul; ${chatSendShortcut} sends`}
              disabled={!isChatReady}
            />
            <button type="submit" disabled={!chatInput.trim() || !isChatReady}>
              Send
            </button>
          </form>
          <div ref={chatEndRef} className="chat-end-anchor" aria-hidden="true" />
        </section>
        ) : null}

      </main>
      {sessionKey && showConversationTopButton ? (
        <button
          ref={conversationTopButtonRef}
          type="button"
          className={`floating-conversation-top ${isDraggingConversationTopButton ? "dragging" : ""}`}
          style={conversationTopButtonPosition ? {
            left: conversationTopButtonPosition.x,
            top: conversationTopButtonPosition.y,
            right: "auto",
            bottom: "auto",
          } : undefined}
          onClick={activateConversationTopButton}
          onPointerDown={startDraggingConversationTopButton}
          onPointerMove={dragConversationTopButton}
          onPointerUp={stopDraggingConversationTopButton}
          onPointerCancel={cancelDraggingConversationTopButton}
          aria-label="Jump to the start of the conversation; drag to reposition"
          title="Drag to reposition; click to jump to the conversation start"
        >
          <span aria-hidden="true">↑</span>
        </button>
      ) : null}
      {!isSoulPage && isCreatingSoul ? (
        <CreateSoulDialog
          pending={pending}
          soulId={createSoulId}
          draft={createSoulDraft}
          enabledChannels={enabledChannels}
          allSoulGroups={allSoulGroups}
          mcpServers={mcpServers}
          modelPresets={modelPresets}
          nanobotTools={nanobotTools}
          globalDisabledTools={globalDisabledTools}
          cronJobRegistry={cronJobRegistry}
          cronJobNames={createSoulCronJobNames}
          skillPools={skillPools}
          skillDrafts={createSoulSkillDrafts}
          setSoulId={setCreateSoulId}
          setDraft={setCreateSoulDraft}
          setCronJobNames={setCreateSoulCronJobNames}
          onCancel={closeCreateSoulDialog}
          onToggleSkill={toggleCreateSoulSkill}
          onUpdateSkillMode={updateCreateSoulSkillMode}
          onUpdateSkillTarget={updateCreateSoulSkillTarget}
          onCreate={() => void createSoul()}
        />
      ) : null}
      {forkDraft ? createPortal(
        <ForkSessionDialog
          pending={pending}
          sourceKey={forkDraft.sourceKey}
          carriedCount={forkDraft.messageCount}
          totalCount={forkDraft.totalCount}
          cutPoint={forkDraft.cutPoint}
          targetKey={forkDraft.targetKey}
          error={forkMessage}
          onTargetKeyChange={(value) => {
            setForkError("");
            setForkDraft((current) => current ? { ...current, targetKey: value } : current);
          }}
          onCancel={() => {
            setForkDraft(null);
            setForkError("");
          }}
          onSubmit={() => void forkSession()}
        />,
        document.body,
      ) : null}
    </div>
  );
}
