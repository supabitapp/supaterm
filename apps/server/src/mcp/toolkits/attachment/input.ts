import { ChatFileAttachment, ChatImageAttachment } from "@supaterm/contracts";
import * as Schema from "effect/Schema";

export const McpAttachmentInput = Schema.Union([ChatImageAttachment, ChatFileAttachment]);
