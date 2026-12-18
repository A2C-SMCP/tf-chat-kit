import {
  ASK_USER_MAX_ANSWER_VALUES,
  ASK_USER_MAX_OPTIONS,
  ASK_USER_MAX_QUESTIONS,
  ASK_USER_MAX_TEXT_CHARACTERS,
  agentEventSchema,
  askUserInteractionResultSchema,
  chatErrorSchema,
  chatSnapshotSchema,
  chatUpdateSchema,
  INTERACTION_MAX_ANSWER_CHARACTERS,
  INTERACTION_MAX_DISPLAY_TEXT_CHARACTERS,
  INTERACTION_MAX_ID_CHARACTERS,
  INTERACTION_MAX_OPTION_VALUE_CHARACTERS,
  INTERACTION_MAX_QUESTION_CHARACTERS,
  compareAgentEventTransitions,
  compareTimelineItems,
  conversationSchema,
  interactionHistorySchema,
  messageSchema,
  sanitizeDiagnosticText,
  sanitizeRaw,
  unknownEventSchema,
  type AgentEvent,
  type AgentEventStatus,
  type AgentEventTransition,
  type AskUserInteractionQuestion,
  type AskUserInteractionResult,
  type AskUserInteractionValue,
  type ChatError,
  type ChatSnapshot,
  type ChatUpdate,
  type Conversation,
  type InteractionHistory,
  type Message,
  type MessageContent,
  type MessageContentPart,
  type MessageResource,
  type MessageRole,
  type ReadonlyJsonValue,
  type Run,
  type ToolEventTransition,
  type ToolReturn,
} from "@turingfocus/chat-protocol";

import { mapToolPresentation, mapToolAttachments } from "./presentation.js";

import { getTransportTaskId, messageDtoSchema } from "./dto.js";
import type {
  ChatErrorRecordDto,
  ConversationDto,
  EventDto,
  HistoryDto,
  MessageDto,
  StatusDto,
} from "./dto.js";

export const TFROBOT_CAPABILITIES = Object.freeze({
  interrupt: true,
  listConversations: true,
  liveUpdates: true,
  loadHistory: true,
  sendAttachments: true,
  sendText: true,
});

const asId = (value: number | string): string => String(value);

export const syntheticRunId = (conversationId: string): string =>
  `run:${conversationId}:active`;

const safeRaw = (value: unknown): ReadonlyJsonValue | undefined => {
  try {
    return sanitizeRaw(value);
  } catch {
    return undefined;
  }
};

const optionalRaw = (
  value: unknown,
): { readonly raw?: ReadonlyJsonValue | undefined } => {
  const raw = safeRaw(value);
  return raw === undefined ? {} : { raw };
};

const toolResult = (value: unknown): ReadonlyJsonValue => {
  const result = safeRaw(value);
  return result === undefined
    ? "[Tool result omitted: exceeds safe display size or structure limits]"
    : result;
};

const extraRaw = (
  value: Record<string, unknown>,
  knownKeys: ReadonlySet<string>,
): { readonly raw?: ReadonlyJsonValue | undefined } => {
  const extras: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (!knownKeys.has(key)) extras[key] = item;
  }
  return Object.keys(extras).length === 0 ? {} : optionalRaw(extras);
};

const CONVERSATION_KEYS = new Set([
  "conversationId",
  "description",
  "title",
  "updateTimestamp",
]);
const MESSAGE_KEYS = new Set([
  "elementId",
  "additionalKwargs",
  "attachments",
  "content",
  "conversationId",
  "createTimestamp",
  "creator",
  "msgId",
  "msgType",
  "reasoningContent",
  "role",
  "sequence",
]);
const EVENT_KEYS = new Set([
  "generatedTexts",
  "content",
  "conversationId",
  "createTimestamp",
  "eventCreateTimestamp",
  "eventId",
  "eventScene",
  "exception",
  "sequence",
  "status",
  "transitionId",
  "transitionSequence",
]);

const messageRaw = (
  dto: MessageDto,
): { readonly raw?: ReadonlyJsonValue | undefined } => {
  const raw: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(dto)) {
    if (!MESSAGE_KEYS.has(key)) raw[key] = value;
  }
  if (!isEmptyRecord(dto.additionalKwargs)) {
    raw["additionalKwargs"] = dto.additionalKwargs;
  }
  if (dto.attachments != null) raw["attachments"] = dto.attachments;
  if (Array.isArray(dto.reasoningContent)) {
    raw["reasoningContent"] = dto.reasoningContent;
  }
  return Object.keys(raw).length === 0 ? {} : optionalRaw(raw);
};

const reasoningText = (dto: MessageDto): string | undefined => {
  if (typeof dto.reasoningContent === "string") return dto.reasoningContent;
  if (!Array.isArray(dto.reasoningContent)) return undefined;
  const thinking = dto.reasoningContent.flatMap((entry) => {
    const frozenText = entry["reasoningContent"];
    if (typeof frozenText === "string" && frozenText.length > 0) {
      return [frozenText];
    }
    const currentText = entry["text"];
    return entry["kind"] === "thinking" &&
      typeof currentText === "string" &&
      currentText.length > 0
      ? [currentText]
      : [];
  });
  return thinking.length === 0 ? undefined : thinking.join("\n\n");
};

const summaryOf = (value: unknown, fallback: string): string => {
  if (typeof value === "string" && value.trim().length > 0) {
    return sanitizeDiagnosticText(value);
  }
  return fallback;
};

export const mapConversation = (dto: ConversationDto): Conversation =>
  conversationSchema.parse({
    id: asId(dto.conversationId),
    title: dto.title,
    ...(dto.description == null ? {} : { description: dto.description }),
    ...(dto.updateTimestamp === undefined
      ? {}
      : { updatedAt: dto.updateTimestamp }),
    ...extraRaw(dto, CONVERSATION_KEYS),
  });

const mapRole = (role: string): MessageRole => {
  switch (role.toLocaleLowerCase("en-US")) {
    case "assistant":
    case "system":
    case "tool":
    case "user":
      return role.toLocaleLowerCase("en-US") as MessageRole;
    default:
      return "unknown";
  }
};

const nonEmptyString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined;

const recordOf = (
  value: unknown,
): Readonly<Record<string, unknown>> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;

const messageResource = (
  value: unknown,
  metadata?: unknown,
): MessageResource | undefined => {
  const valueRecord = recordOf(value);
  const metadataRecord = recordOf(metadata);
  const uri =
    nonEmptyString(value) ??
    nonEmptyString(valueRecord?.["url"]) ??
    nonEmptyString(valueRecord?.["uri"]);
  if (uri === undefined) return undefined;
  const mimeType =
    nonEmptyString(valueRecord?.["mimeType"]) ??
    nonEmptyString(valueRecord?.["mime_type"]) ??
    nonEmptyString(metadataRecord?.["mimeType"]) ??
    nonEmptyString(metadataRecord?.["mime_type"]);
  const name =
    nonEmptyString(valueRecord?.["name"]) ??
    nonEmptyString(metadataRecord?.["altText"]) ??
    nonEmptyString(metadataRecord?.["fileName"]);
  const sizeValue = valueRecord?.["size"];
  const size =
    typeof sizeValue === "number" &&
    Number.isInteger(sizeValue) &&
    sizeValue >= 0
      ? sizeValue
      : undefined;
  return {
    uri,
    ...(mimeType === undefined ? {} : { mimeType }),
    ...(name === undefined ? {} : { name }),
    ...(size === undefined ? {} : { size }),
  };
};

const unknownMultipartPart = (value: unknown): MessageContentPart => ({
  kind: "unknown",
  summary: "Unsupported multipart attachment",
  ...optionalRaw(value),
});

const mapMultipartPart = (value: unknown): MessageContentPart => {
  const part = recordOf(value);
  const partType = nonEmptyString(part?.["partType"])?.toLocaleLowerCase(
    "en-US",
  );
  if (partType === "text") {
    if (typeof part?.["text"] !== "string") {
      return unknownMultipartPart(value);
    }
    return {
      kind: "text",
      text: part["text"],
    };
  }
  const mediaType =
    partType === "image_url"
      ? "image"
      : partType === "audio_url"
        ? "audio"
        : partType === "video_url"
          ? "video"
          : undefined;
  if (mediaType !== undefined) {
    const resourceValue = part?.[`${mediaType}Url`];
    const resource = messageResource(resourceValue);
    if (resource === undefined) return unknownMultipartPart(value);
    return {
      kind: "media",
      mediaType,
      summary: resource.name ?? `${mediaType} attachment`,
      resource,
      ...optionalRaw(value),
    };
  }
  if (partType === "pdf_url" || partType === "file_url") {
    const resource = messageResource(
      part?.[partType === "pdf_url" ? "pdfUrl" : "fileUrl"],
    );
    if (resource === undefined) return unknownMultipartPart(value);
    return {
      kind: "file",
      summary: resource.name ?? "File attachment",
      resource,
      ...optionalRaw(value),
    };
  }
  return unknownMultipartPart(value);
};

// Only unwrap the user envelope emitted by buildTFRobotOutboundMessage.
// A leading text/media message may precede the generic files.
const attachmentParts = (dto: MessageDto): MessageContentPart[] | undefined => {
  const children = dto.content;
  if (
    dto.role !== "user" ||
    dto["historyPrefix"] !== "" ||
    !Array.isArray(children) ||
    children.length < 2 ||
    children.length > 20
  )
    return undefined;

  const parts: MessageContentPart[] = [];
  for (const [index, child] of children.entries()) {
    const parsed = messageDtoSchema.safeParse(child);
    if (!parsed.success) return undefined;
    const item = parsed.data;
    if (
      item.role !== "user" ||
      String(item.conversationId) !== String(dto.conversationId)
    )
      return undefined;
    const type = item.msgType.toLowerCase();
    if (
      type !== "file" &&
      (index !== 0 ||
        !["text", "image", "audio", "video", "multipart"].includes(type))
    )
      return undefined;
    const content = mapSingleContent(item);
    if (content.kind === "multipart") parts.push(...content.parts);
    else parts.push(content);
    if (parts.length > 20) return undefined;
  }
  return parts;
};

const mapMessageContent = (dto: MessageDto): MessageContent => {
  if (dto.msgType.toLowerCase() === "history") {
    const parts = attachmentParts(dto);
    if (parts)
      return {
        kind: "multipart",
        parts,
        summary: "Multipart message",
        ...optionalRaw({ content: dto.content }),
      };
  }
  return mapSingleContent(dto);
};

const mapSingleContent = (dto: MessageDto): MessageContent => {
  const type = dto.msgType.toLocaleLowerCase("en-US");
  if (type === "text" && typeof dto.content === "string") {
    return { kind: "text", text: dto.content };
  }
  if (type === "audio" || type === "image" || type === "video") {
    const resource = messageResource(dto.content, dto.additionalKwargs);
    return {
      kind: "media",
      mediaType: type,
      summary: resource?.name ?? summaryOf(dto.content, `${type} message`),
      ...(resource === undefined ? {} : { resource }),
      ...optionalRaw({
        content: dto.content,
        attachments: dto.attachments,
        additionalKwargs: dto.additionalKwargs,
      }),
    };
  }
  if (type === "file") {
    const resource = messageResource(dto.content, dto.additionalKwargs);
    return {
      kind: "file",
      summary: resource?.name ?? summaryOf(dto.content, "File message"),
      ...(resource === undefined ? {} : { resource }),
      ...optionalRaw({
        content: dto.content,
        attachments: dto.attachments,
        additionalKwargs: dto.additionalKwargs,
      }),
    };
  }
  if (type === "multipart" && Array.isArray(dto.content)) {
    const parts = dto.content.slice(0, 20).map(mapMultipartPart);
    if (parts.length > 0) {
      return {
        kind: "multipart",
        parts,
        summary: "Multipart message",
        ...optionalRaw({ content: dto.content }),
      };
    }
  }
  if (type === "contact") {
    return {
      kind: "contact",
      ...(nonEmptyString(recordOf(dto.content)?.["name"]) === undefined
        ? {}
        : { displayName: nonEmptyString(recordOf(dto.content)?.["name"]) }),
      ...(messageResource(recordOf(dto.content)?.["avatar"]) === undefined
        ? {}
        : { avatar: messageResource(recordOf(dto.content)?.["avatar"]) }),
      summary: summaryOf(dto.content, "Contact message"),
      ...optionalRaw({ content: dto.content }),
    };
  }
  if (type === "url") {
    return {
      kind: "url",
      ...(messageResource(dto.content) === undefined
        ? {}
        : { resource: messageResource(dto.content) }),
      summary: summaryOf(dto.content, "URL message"),
      ...optionalRaw({ content: dto.content }),
    };
  }
  return {
    kind: "unknown",
    summary: summaryOf(dto.content, `Unsupported message type: ${dto.msgType}`),
    ...optionalRaw({
      msgType: dto.msgType,
      content: dto.content,
      attachments: dto.attachments,
      additionalKwargs: dto.additionalKwargs,
    }),
  };
};

export const mapMessage = (dto: MessageDto): Message => {
  const reasoning = reasoningText(dto);
  return messageSchema.parse({
    kind: "message",
    id:
      dto.msgId == null
        ? `message:${asId(dto.conversationId)}:${dto.createTimestamp}`
        : asId(dto.msgId),
    conversationId: asId(dto.conversationId),
    role: mapRole(dto.role),
    ...(mapRole(dto.role) === "user" && typeof dto.elementId === "string"
      ? { serverMessageId: dto.elementId }
      : {}),
    content: mapMessageContent(dto),
    createdAt: dto.createTimestamp,
    ...(dto.sequence === undefined ? {} : { sequence: dto.sequence }),
    ...(dto.creator == null
      ? {}
      : {
          author: {
            ...(dto.creator.uid == null ? {} : { id: asId(dto.creator.uid) }),
            ...(dto.creator.name == null
              ? {}
              : { displayName: dto.creator.name }),
            ...(dto.creator.avatar == null
              ? {}
              : { avatarUrl: dto.creator.avatar }),
          },
        }),
    ...(reasoning === undefined ? {} : { reasoning }),
    ...messageRaw(dto),
  });
};

function isEmptyRecord(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === 0
  );
}

const mapEventStatus = (status: string): AgentEventStatus => {
  switch (status.toLocaleLowerCase("en-US")) {
    case "aborted":
    case "failed":
    case "running":
    case "success":
    case "timeout":
      return status.toLocaleLowerCase("en-US") as AgentEventStatus;
    default:
      return "unknown";
  }
};

const parseJsonIfPossible = (value: unknown): unknown => {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const askUserToolNames = new Set([
  "askuser",
  "askuserquestions",
  "askusertool",
]);

/** Case/separator-insensitive tool identity shared by Ask User and colleague. */
const normalizeToolName = (value: unknown): string =>
  typeof value === "string"
    ? value
        .trim()
        .toLocaleLowerCase("en-US")
        .replace(/[^a-z0-9]/g, "")
    : "";

const isAskUserToolName = (value: unknown): boolean =>
  askUserToolNames.has(normalizeToolName(value));

const stringValue = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim().length > 0
    ? sanitizeDiagnosticText(value)
    : typeof value === "number" || typeof value === "boolean"
      ? String(value)
      : undefined;

const displayStringValue = (value: unknown): string | undefined => {
  const normalized = stringValue(value);
  if (normalized === undefined) return undefined;
  return normalized.slice(0, ASK_USER_MAX_TEXT_CHARACTERS);
};

const mapAskUserInteractionValue = (
  value: unknown,
): AskUserInteractionValue | undefined => {
  if (!Array.isArray(value)) return displayStringValue(value);
  const normalized = value
    .slice(0, ASK_USER_MAX_ANSWER_VALUES)
    .flatMap((item) => {
      const entry = displayStringValue(item);
      return entry === undefined ? [] : [entry];
    });
  return normalized.length > 0 || value.length === 0 ? normalized : undefined;
};

const mapAskUserOptions = (
  value: unknown,
): AskUserInteractionQuestion["options"] => {
  if (!Array.isArray(value)) return [];
  const options = value.slice(0, ASK_USER_MAX_OPTIONS).flatMap((option) => {
    if (typeof option === "string") {
      const label = displayStringValue(option);
      return label === undefined ? [] : [{ label, value: label }];
    }
    if (!isRecord(option)) return [];
    const label = displayStringValue(option["label"]);
    if (label === undefined) return [];
    const normalizedValue = displayStringValue(option["value"]) ?? label;
    const description = displayStringValue(option["description"]);
    return [
      {
        label,
        value: normalizedValue,
        ...(description === undefined ? {} : { description }),
      },
    ];
  });
  const seenValues = new Set<string>();
  return options.filter(({ value: optionValue }) => {
    if (seenValues.has(optionValue)) return false;
    seenValues.add(optionValue);
    return true;
  });
};

const mapAskUserQuestions = (
  value: unknown,
): readonly AskUserInteractionQuestion[] => {
  const record = isRecord(value) ? value : undefined;
  const candidates = Array.isArray(value)
    ? value
    : Array.isArray(record?.["questions"])
      ? record["questions"]
      : record === undefined
        ? []
        : [record];
  return candidates
    .slice(0, ASK_USER_MAX_QUESTIONS)
    .flatMap((candidate, index) => {
      if (!isRecord(candidate)) return [];
      const prompt =
        displayStringValue(candidate["question"]) ??
        displayStringValue(candidate["prompt"]) ??
        displayStringValue(candidate["message"]);
      if (prompt === undefined) return [];
      const title =
        displayStringValue(candidate["title"]) ??
        displayStringValue(candidate["header"]);
      const description = displayStringValue(candidate["description"]);
      const placeholder = displayStringValue(candidate["placeholder"]);
      const defaultValue = mapAskUserInteractionValue(candidate["default"]);
      const options = mapAskUserOptions(
        candidate["options"] ?? candidate["choices"],
      );
      return [
        {
          id: String(index),
          prompt,
          ...(title === undefined ? {} : { title }),
          ...(description === undefined ? {} : { description }),
          ...(placeholder === undefined ? {} : { placeholder }),
          required:
            typeof candidate["required"] === "boolean"
              ? candidate["required"]
              : true,
          multiple:
            candidate["multiSelect"] === true ||
            candidate["multi_select"] === true,
          ...(defaultValue === undefined ? {} : { defaultValue }),
          options,
        },
      ];
    });
};

const mapAnswerRecord = (
  value: unknown,
  questionSource: unknown,
  questions: readonly AskUserInteractionQuestion[],
): Readonly<Record<string, AskUserInteractionValue>> | undefined => {
  if (!isRecord(value)) return undefined;
  const questionRecord = isRecord(questionSource) ? questionSource : undefined;
  const candidates = Array.isArray(questionSource)
    ? questionSource
    : Array.isArray(questionRecord?.["questions"])
      ? questionRecord["questions"]
      : questionRecord === undefined
        ? []
        : [questionRecord];
  const answers: Record<string, AskUserInteractionValue> = {};
  for (const question of questions) {
    const index = Number(question.id);
    const candidate = candidates[index];
    const sourceId = isRecord(candidate)
      ? (stringValue(candidate["id"]) ?? question.id)
      : question.id;
    const answer = Object.hasOwn(value, sourceId)
      ? value[sourceId]
      : value[question.id];
    const normalized = mapAskUserInteractionValue(answer);
    if (normalized !== undefined) answers[question.id] = normalized;
  }
  return Object.keys(answers).length === 0 ? undefined : answers;
};

const mapAskUserResult = (
  toolName: unknown,
  toolCall: Record<string, unknown> | undefined,
  toolReturn: Record<string, unknown> | undefined,
): AskUserInteractionResult | undefined => {
  const originValue = parseJsonIfPossible(toolReturn?.["origin"]);
  const origin = isRecord(originValue) ? originValue : undefined;
  if (
    origin === undefined ||
    (!isAskUserToolName(toolName) && !isAskUserToolName(origin["type"]))
  ) {
    return undefined;
  }
  const response = isRecord(origin["response"])
    ? origin["response"]
    : undefined;
  const requestId =
    stringValue(origin["requestId"]) ??
    stringValue(response?.["requestId"]) ??
    stringValue(toolCall?.["toolId"]);
  const functionCall = isRecord(toolCall?.["functionCall"])
    ? toolCall["functionCall"]
    : undefined;
  const parameters = parseJsonIfPossible(functionCall?.["parameters"]);
  const questionSource = origin["questions"] ?? parameters;
  const questions = mapAskUserQuestions(questionSource);
  if (requestId === undefined || questions.length === 0) return undefined;

  const rawStatus = stringValue(origin["status"])?.toLocaleLowerCase("en-US");
  const originError = displayStringValue(origin["error"]);
  const responseError = displayStringValue(response?.["error"]);
  const meta = isRecord(toolReturn?.["meta"]) ? toolReturn["meta"] : undefined;
  const status: AskUserInteractionResult["status"] =
    rawStatus === "failed"
      ? "failed"
      : rawStatus === "timeout" || response?.["timedOut"] === true
        ? "timeout"
        : rawStatus === "cancelled" || response?.["cancelled"] === true
          ? "cancelled"
          : rawStatus === "chat-about-this" ||
              response?.["chatAboutThis"] === true
            ? "chat-about-this"
            : originError !== undefined ||
                responseError !== undefined ||
                origin["success"] === false ||
                response?.["success"] === false ||
                meta?.["success"] === false
              ? "failed"
              : "answered";
  const answers = mapAnswerRecord(
    response?.["answers"] ?? origin["answers"],
    questionSource,
    questions,
  );
  const error = originError ?? responseError;
  const parsed = askUserInteractionResultSchema.safeParse({
    kind: "ask-user",
    requestId,
    status,
    questions,
    ...(answers === undefined ? {} : { answers }),
    ...(error === undefined ? {} : { error }),
  });
  return parsed.success ? parsed.data : undefined;
};

const colleagueToolNames = {
  ask: new Set(["askcolleague", "askcolleaguetool", "askcolleagues"]),
  answer: new Set([
    "answercolleague",
    "answercolleaguetool",
    "answercolleagues",
  ]),
} as const;

const colleagueDirection = (value: unknown): "ask" | "answer" | undefined => {
  const normalized = normalizeToolName(value);
  if (colleagueToolNames.answer.has(normalized)) return "answer";
  if (colleagueToolNames.ask.has(normalized)) return "ask";
  return undefined;
};

const colleagueReturnData = (
  toolReturn: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined => {
  const meta = isRecord(toolReturn?.["meta"]) ? toolReturn["meta"] : undefined;
  const mcp = isRecord(meta?.["__MCP__"]) ? meta["__MCP__"] : undefined;
  const transformed = mcp?.["a2c_vrl_transformed"];
  if (typeof transformed === "string") {
    try {
      const parsed = JSON.parse(transformed) as unknown;
      if (isRecord(parsed)) return parsed;
    } catch {
      // Fall back to origin below.
    }
  }
  const origin = parseJsonIfPossible(toolReturn?.["origin"]);
  return isRecord(origin) ? origin : undefined;
};

const colleagueParameters = (
  functionCall: Record<string, unknown> | undefined,
): { readonly params: Record<string, unknown>; readonly raw: unknown } => {
  const raw = functionCall?.["parameters"];
  const parsed = parseJsonIfPossible(raw);
  return { params: isRecord(parsed) ? parsed : {}, raw };
};

const boundedText = (value: unknown, maximum: number): string | undefined =>
  stringValue(value)?.slice(0, maximum);

const colleagueText = (value: unknown, maximum: number): string | undefined => {
  if (Array.isArray(value)) {
    const values = value.flatMap((entry) => {
      const text = boundedText(entry, INTERACTION_MAX_OPTION_VALUE_CHARACTERS);
      return text === undefined ? [] : [text];
    });
    return values.length === 0
      ? undefined
      : values.join("、").slice(0, maximum);
  }
  return boundedText(value, maximum);
};

const colleagueQuestion = (
  params: Record<string, unknown>,
  raw: unknown,
  maximum: number,
): string | undefined => {
  const direct = boundedText(params["question"], maximum);
  if (direct !== undefined) return direct;
  if (typeof raw !== "string") return undefined;
  const match = /["']?question["']?\s*[:=]\s*["']([^"']+)["']/u.exec(raw);
  return match?.[1] === undefined ? undefined : boundedText(match[1], maximum);
};

const colleagueAnswer = (
  params: Record<string, unknown>,
  raw: unknown,
  maximum: number,
): string | undefined => {
  const direct = boundedText(params["answer"], maximum);
  if (direct !== undefined) return direct;
  const selected = params["selected_options"] ?? params["selectedOptions"];
  if (Array.isArray(selected)) {
    const values = selected.flatMap((value) => {
      const entry = boundedText(value, INTERACTION_MAX_OPTION_VALUE_CHARACTERS);
      return entry === undefined ? [] : [entry];
    });
    if (values.length > 0) return values.join("、").slice(0, maximum);
  }
  if (typeof raw !== "string") return undefined;
  const match = /["']?answer["']?\s*[:=]\s*["']([^"']+)["']/u.exec(raw);
  return match?.[1] === undefined ? undefined : boundedText(match[1], maximum);
};

const mapInteractionHistory = (
  toolName: unknown,
  toolCall: Record<string, unknown> | undefined,
  toolReturn: Record<string, unknown> | undefined,
): InteractionHistory | undefined => {
  const functionCall = isRecord(toolCall?.["functionCall"])
    ? toolCall["functionCall"]
    : undefined;
  const direction =
    colleagueDirection(toolName) ?? colleagueDirection(functionCall?.["name"]);
  if (direction === undefined) return undefined;
  const data = colleagueReturnData(toolReturn);
  if (data === undefined) return undefined;
  const status = boundedText(
    data["status"],
    INTERACTION_MAX_DISPLAY_TEXT_CHARACTERS,
  );
  const error = boundedText(
    data["error"],
    INTERACTION_MAX_DISPLAY_TEXT_CHARACTERS,
  );
  if (status === undefined && error === undefined) return undefined;
  const { params, raw } = colleagueParameters(functionCall);
  const interactionId =
    boundedText(data["interactionId"], INTERACTION_MAX_ID_CHARACTERS) ??
    boundedText(toolCall?.["toolId"], INTERACTION_MAX_ID_CHARACTERS);
  if (interactionId === undefined) return undefined;
  const question =
    boundedText(data["question"], INTERACTION_MAX_QUESTION_CHARACTERS) ??
    colleagueQuestion(params, raw, INTERACTION_MAX_QUESTION_CHARACTERS);
  const answer =
    colleagueText(data["answer"], INTERACTION_MAX_ANSWER_CHARACTERS) ??
    colleagueAnswer(params, raw, INTERACTION_MAX_ANSWER_CHARACTERS);
  const answeredBy = boundedText(
    data["answeredBy"],
    INTERACTION_MAX_DISPLAY_TEXT_CHARACTERS,
  );
  const parsed = interactionHistorySchema.safeParse({
    kind: "interaction-history",
    interactionId,
    direction,
    status: status ?? "error",
    ...(question === undefined ? {} : { question }),
    ...(answer === undefined ? {} : { answer }),
    ...(answeredBy === undefined ? {} : { answeredBy }),
    ...(typeof data["answeredAt"] === "number"
      ? { answeredAt: data["answeredAt"] }
      : {}),
    ...(error === undefined ? {} : { error }),
  });
  return parsed.success ? parsed.data : undefined;
};

const eventIdentity = (dto: EventDto): string =>
  dto.eventId == null
    ? `event:${asId(dto.conversationId)}:${dto.createTimestamp}:${dto.eventScene}`
    : asId(dto.eventId);

const mapEventError = (dto: EventDto): ChatError | undefined => {
  if (dto.exception == null) return undefined;
  return chatErrorSchema.parse({
    code: "server",
    message: summaryOf(dto.exception, "TFRobot event failed"),
    retryable: false,
    conversationId: asId(dto.conversationId),
    ...optionalRaw({ exception: dto.exception }),
  });
};

const mapToolTransition = (
  dto: EventDto,
  transitionId: string,
): ToolEventTransition | undefined => {
  if (!isRecord(dto.content)) return undefined;
  const toolCallValue = dto.content["toolCall"];
  const toolReturnValue = dto.content["toolReturn"];
  const toolCall = isRecord(toolCallValue) ? toolCallValue : undefined;
  const functionCall = isRecord(toolCall?.["functionCall"])
    ? toolCall["functionCall"]
    : undefined;
  const name = functionCall?.["name"];
  const toolReturn = isRecord(toolReturnValue) ? toolReturnValue : undefined;
  const meta = isRecord(toolReturn?.["meta"]) ? toolReturn["meta"] : undefined;
  const normalizedToolCall =
    typeof name === "string" && name.length > 0
      ? {
          ...(toolCall?.["toolId"] == null
            ? {}
            : { id: asId(toolCall["toolId"] as number | string) }),
          name,
          ...(typeof functionCall?.["description"] === "string"
            ? { description: functionCall["description"] }
            : {}),
          ...(functionCall?.["parameters"] === undefined
            ? {}
            : {
                arguments: safeRaw(
                  parseJsonIfPossible(functionCall["parameters"]),
                ),
              }),
          ...(typeof toolCall?.["index"] === "number"
            ? { index: toolCall["index"] }
            : {}),
        }
      : undefined;
  const result =
    toolReturn?.["origin"] === undefined
      ? undefined
      : toolResult(toolReturn["origin"]);
  const success =
    typeof meta?.["success"] === "boolean" ? meta["success"] : undefined;
  const done = typeof meta?.["done"] === "boolean" ? meta["done"] : undefined;
  let normalizedToolReturn: ToolReturn | undefined;
  if (result !== undefined) {
    normalizedToolReturn = {
      result,
      ...(success === undefined ? {} : { success }),
      ...(done === undefined ? {} : { done }),
      ...optionalRaw(toolReturn),
    };
  } else if (success !== undefined) {
    normalizedToolReturn = {
      success,
      ...(done === undefined ? {} : { done }),
      ...optionalRaw(toolReturn),
    };
  } else if (done !== undefined) {
    normalizedToolReturn = {
      done,
      ...optionalRaw(toolReturn),
    };
  }
  if (toolReturn !== undefined) {
    const presentation = mapToolPresentation(toolReturn);
    const attachments = mapToolAttachments(toolReturn["attachments"]);
    const [firstAttachment, ...otherAttachments] = attachments;
    if (presentation !== undefined) {
      normalizedToolReturn = {
        ...normalizedToolReturn,
        presentation,
        ...(attachments.length === 0 ? {} : { attachments }),
      };
    } else if (firstAttachment !== undefined) {
      normalizedToolReturn = {
        ...normalizedToolReturn,
        attachments: [firstAttachment, ...otherAttachments],
      };
    }
  }
  if (normalizedToolCall === undefined && normalizedToolReturn === undefined) {
    return undefined;
  }
  const interaction = mapAskUserResult(name, toolCall, toolReturn);
  const interactionHistory =
    interaction === undefined
      ? mapInteractionHistory(name, toolCall, toolReturn)
      : undefined;
  return {
    id: transitionId,
    status: mapEventStatus(dto.status),
    occurredAt: dto.createTimestamp,
    ...(dto.transitionSequence === undefined
      ? {}
      : { sequence: dto.transitionSequence }),
    ...(mapEventError(dto) === undefined ? {} : { error: mapEventError(dto) }),
    ...(normalizedToolCall === undefined
      ? {}
      : { toolCall: normalizedToolCall }),
    ...(normalizedToolReturn === undefined
      ? {}
      : { toolReturn: normalizedToolReturn }),
    ...(interaction === undefined ? {} : { interaction }),
    ...(interactionHistory === undefined ? {} : { interactionHistory }),
    ...extraRaw(dto, EVENT_KEYS),
  };
};

export const mapEvent = (dto: EventDto): AgentEvent => {
  const id = eventIdentity(dto);
  const transitionId =
    dto.transitionId === undefined
      ? `${id}:${dto.status}:${dto.createTimestamp}`
      : asId(dto.transitionId);
  const isTool = dto.eventScene.toLocaleLowerCase("en-US") === "tool";
  const toolTransition = mapToolTransition(dto, transitionId);
  if (isTool && toolTransition === undefined) {
    return agentEventSchema.parse({
      kind: "agent-event",
      eventCategory: "generic",
      id,
      conversationId: asId(dto.conversationId),
      eventType: dto.eventScene,
      status: mapEventStatus(dto.status),
      createdAt: dto.eventCreateTimestamp ?? dto.createTimestamp,
      ...(dto.sequence === undefined ? {} : { sequence: dto.sequence }),
      transitions: [
        {
          id: transitionId,
          status: mapEventStatus(dto.status),
          occurredAt: dto.createTimestamp,
          ...(dto.transitionSequence === undefined
            ? {}
            : { sequence: dto.transitionSequence }),
          summary: "Tool event payload could not be normalized",
          ...(mapEventError(dto) === undefined
            ? {}
            : { error: mapEventError(dto) }),
          ...extraRaw(dto, EVENT_KEYS),
        },
      ],
      summary: "Tool event payload could not be normalized",
      ...extraRaw(dto, EVENT_KEYS),
    });
  }
  const transition: AgentEventTransition | ToolEventTransition =
    toolTransition ?? {
      ...(dto.eventScene === "LLM" &&
      dto.status === "success" &&
      dto.generatedTexts != null
        ? {
            generatedTexts: dto.generatedTexts.filter(
              (text) => text.trim().length > 0,
            ),
          }
        : {}),
      id: transitionId,
      status: mapEventStatus(dto.status),
      occurredAt: dto.createTimestamp,
      ...(dto.transitionSequence === undefined
        ? {}
        : { sequence: dto.transitionSequence }),
      ...(typeof dto.content === "string" || dto.content === undefined
        ? {}
        : { content: toolResult(dto.content) }),
      ...(typeof dto.content === "string"
        ? { summary: sanitizeDiagnosticText(dto.content) }
        : {}),
      ...(mapEventError(dto) === undefined
        ? {}
        : { error: mapEventError(dto) }),
      ...extraRaw(dto, EVENT_KEYS),
    };
  return agentEventSchema.parse({
    kind: "agent-event",
    eventCategory: toolTransition === undefined ? "generic" : "tool",
    id,
    conversationId: asId(dto.conversationId),
    eventType: dto.eventScene,
    status: transition.status,
    createdAt: dto.eventCreateTimestamp ?? dto.createTimestamp,
    ...(dto.sequence === undefined ? {} : { sequence: dto.sequence }),
    transitions: [transition],
    ...(transition.summary === undefined
      ? {}
      : { summary: transition.summary }),
    ...extraRaw(dto, EVENT_KEYS),
  });
};

const mergeEvents = (events: readonly AgentEvent[]): readonly AgentEvent[] => {
  const merged = new Map<string, AgentEvent>();
  for (const event of events) {
    const current = merged.get(event.id);
    if (
      current === undefined ||
      current.eventCategory !== event.eventCategory ||
      current.eventType !== event.eventType
    ) {
      merged.set(event.id, event);
      continue;
    }
    const transitions = new Map(
      current.transitions.map((transition) => [transition.id, transition]),
    );
    for (const transition of event.transitions) {
      transitions.set(transition.id, transition);
    }
    const ordered = [...transitions.values()].sort(
      compareAgentEventTransitions,
    );
    const latest = ordered.at(-1)!;
    merged.set(
      event.id,
      agentEventSchema.parse({
        ...current,
        status: latest.status,
        createdAt: Math.min(current.createdAt, event.createdAt),
        transitions: ordered,
        ...(latest.summary === undefined ? {} : { summary: latest.summary }),
      }),
    );
  }
  return [...merged.values()];
};

export const mapRun = (conversationId: string, dto: StatusDto): Run | null => {
  if (!dto.working) return null;
  const taskId = getTransportTaskId(dto);
  const hasTransportTaskId = taskId !== undefined;
  return {
    id: taskId ?? syntheticRunId(conversationId),
    conversationId,
    status: "running",
    canInterrupt: hasTransportTaskId,
    ...(dto.startedAt === undefined ? {} : { startedAt: dto.startedAt }),
  };
};

/** No identity inference: realtime IDs are local observation IDs, history IDs are durable. */
export const mapConversationFailure = (
  dto: {
    conversationId: string | number;
    error: unknown;
    code?: string | null | undefined;
    createTimestamp?: number | undefined;
  },
  id: string,
  now: number,
  record?: ChatErrorRecordDto,
): AgentEvent => {
  const original = record?.message;
  const originalText =
    original?.role === "user" &&
    original.msgType === "text" &&
    String(original.conversationId) === String(dto.conversationId) &&
    typeof original.content === "string" &&
    original.content.trim().length > 0 &&
    original.content.length <= 262_144
      ? original.content
      : undefined;
  const safeOriginalText =
    originalText === undefined
      ? undefined
      : sanitizeDiagnosticText(originalText);
  const message = sanitizeDiagnosticText(
    typeof dto.error === "string" ? dto.error : "TFRobot run failed",
  ).slice(0, 65_536);
  return agentEventSchema.parse({
    kind: "agent-event",
    id,
    conversationId: String(dto.conversationId),
    eventCategory: "generic",
    eventType: "conversation.failure",
    status: "failed",
    createdAt: dto.createTimestamp ?? now,
    summary: message.slice(0, 256),
    transitions: [
      {
        id: "failure",
        status: "failed",
        occurredAt: dto.createTimestamp ?? now,
        failure: {
          message,
          source: record === undefined ? "realtime" : "history",
          ...(record === undefined ? {} : { recordId: String(record.id) }),
          ...(dto.code == null || dto.code.length === 0
            ? {}
            : { businessCode: sanitizeDiagnosticText(dto.code).slice(0, 256) }),
          ...(safeOriginalText === undefined ||
          safeOriginalText.length > 262_144
            ? {}
            : {
                originalMessage: {
                  ...(original?.msgId == null
                    ? {}
                    : { id: String(original.msgId) }),
                  text: safeOriginalText,
                },
              }),
        },
      },
    ],
  });
};

export const mapHistoricalFailure = (dto: ChatErrorRecordDto): AgentEvent =>
  mapConversationFailure(
    dto,
    `conversation.failure:history:${dto.id}`,
    dto.createTimestamp,
    dto,
  );

export const mapFailureUpdate = (dto: ChatErrorRecordDto): ChatUpdate => {
  const event = mapHistoricalFailure(dto);
  return {
    kind: "event.transition.upsert",
    conversationId: event.conversationId,
    event: {
      id: event.id,
      eventCategory: "generic",
      eventType: event.eventType,
      createdAt: event.createdAt,
      transition: event.transitions[0]!,
    },
  };
};

export const mapSnapshot = (
  conversation: Conversation,
  history: HistoryDto,
  status: StatusDto | undefined,
  messageMapper: (dto: MessageDto) => Message = mapMessage,
): ChatSnapshot => {
  const timeline = [
    ...(history.messages ?? []).map(messageMapper),
    ...mergeEvents((history.events ?? []).map(mapEvent)),
    ...(history.errors ?? []).map(mapHistoricalFailure),
  ].sort(compareTimelineItems);
  return chatSnapshotSchema.parse({
    conversation,
    timeline,
    ...(status === undefined
      ? { run: null, runStatusUnavailable: true }
      : { run: mapRun(conversation.id, status) }),
    capabilities: TFROBOT_CAPABILITIES,
    pageInfo: {
      hasPreviousPage: Boolean(history.cursor),
      ...(history.cursor == null || history.cursor.length === 0
        ? {}
        : { previousCursor: history.cursor }),
    },
  });
};

export const mapMessageUpdate = (
  dto: MessageDto,
  messageMapper: (dto: MessageDto) => Message = mapMessage,
): ChatUpdate =>
  chatUpdateSchema.parse({
    kind: "timeline.upsert",
    conversationId: asId(dto.conversationId),
    item: messageMapper(dto),
  });

export const mapEventUpdate = (dto: EventDto): ChatUpdate => {
  const event = mapEvent(dto);
  return chatUpdateSchema.parse({
    kind: "event.transition.upsert",
    conversationId: event.conversationId,
    event: {
      id: event.id,
      eventCategory: event.eventCategory,
      eventType: event.eventType,
      ...(dto.eventCreateTimestamp === undefined
        ? {}
        : { createdAt: dto.eventCreateTimestamp }),
      ...(event.sequence === undefined ? {} : { sequence: event.sequence }),
      transition: event.transitions[0]!,
    },
  });
};

export const mapUnknownSocketEvent = (
  eventName: string,
  payload: unknown,
  conversationId: string,
  now: number,
): ChatUpdate => {
  const safeEventName = sanitizeDiagnosticText(eventName);
  const record = isRecord(payload) ? payload : undefined;
  const idValue = record?.["id"] ?? record?.["eventId"];
  const createdAtValue = record?.["createTimestamp"];
  const summaryValue = record?.["summary"];
  const sequenceValue = record?.["sequence"];
  const payloadConversationId =
    record?.["conversationId"] ?? record?.["conversation_id"];
  const targetConversationId =
    typeof payloadConversationId === "string" ||
    typeof payloadConversationId === "number"
      ? String(payloadConversationId)
      : conversationId;
  const rawPayload =
    record === undefined
      ? payload
      : Object.fromEntries(
          Object.entries(record).filter(
            ([key]) =>
              key !== "id" &&
              key !== "eventId" &&
              key !== "conversationId" &&
              key !== "conversation_id" &&
              key !== "createTimestamp" &&
              key !== "summary" &&
              key !== "sequence",
          ),
        );
  return chatUpdateSchema.parse({
    kind: "timeline.upsert",
    conversationId: targetConversationId,
    item: unknownEventSchema.parse({
      kind: "unknown-event",
      id:
        typeof idValue === "string" || typeof idValue === "number"
          ? String(idValue)
          : `socket:${targetConversationId}:${safeEventName}:${now}`,
      conversationId: targetConversationId,
      originalType: safeEventName,
      createdAt:
        typeof createdAtValue === "number" && Number.isFinite(createdAtValue)
          ? createdAtValue
          : now,
      summary:
        typeof summaryValue === "string"
          ? sanitizeDiagnosticText(summaryValue)
          : `Unsupported realtime event: ${safeEventName}`,
      ...(typeof sequenceValue === "number" &&
      Number.isInteger(sequenceValue) &&
      sequenceValue >= 0
        ? { sequence: sequenceValue }
        : {}),
      ...optionalRaw(rawPayload),
    }),
  });
};
