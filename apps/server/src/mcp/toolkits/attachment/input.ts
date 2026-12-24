import { AgentChatFileAttachment, ChatImageAttachment } from "@supaterm/contracts/chatAttachment";
import * as Schema from "effect/Schema";

export const McpAttachmentInput = Schema.Union([ChatImageAttachment, AgentChatFileAttachment]);
