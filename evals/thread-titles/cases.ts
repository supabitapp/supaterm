import {
  formatThreadTitleContext,
  type ThreadTitleMessage,
} from "@supaterm/provider-core/server/threadTitleContext";
import type { ThreadTitlePromptInput } from "@supaterm/provider-core/server/textGenerationPrompts";
import { textCase } from "../text.ts";

const user = (text: string): ThreadTitleMessage => ({ role: "user", text });
const assistant = (text: string): ThreadTitleMessage => ({ role: "assistant", text });
const chart = "[Format chart labels](supaterm-context://v1/thread/chart)";
const fixtures: Array<{
  id: string;
  messages: ThreadTitleMessage[];
  options?: Omit<ThreadTitlePromptInput, "message">;
  title: string;
  must: RegExp[];
  avoid?: RegExp;
  rubric: string;
}> = [
  {
    id: "referenced-thread-startup",
    messages: [user(`Why did ${chart} fail to start twice?`)],
    title: "Thread Startup Failure",
    must: [/thread/i, /start|launch|retry/i],
    avoid: /chart|format/i,
    rubric: "Identify the startup failure. The linked title is incidental.",
  },
  {
    id: "referenced-thread-subject",
    messages: [user(`Continue ${chart}. Inherit the cells' number format.`)],
    title: "Chart Label Number Formats",
    must: [/chart/i, /format|number/i],
    rubric: "Keep chart formatting when the user continues that work.",
  },
  {
    id: "linked-reset-credits",
    messages: [user("Review PR #42")],
    options: { linkedContext: "PR #42: Route reset credits to the original account." },
    title: "Reset Credit Routing Review",
    must: [/credit/i, /reset|rout/i],
    avoid: /#?42/,
    rubric: "Use the linked change to name credit routing.",
  },
  {
    id: "onboarding-merge",
    messages: [
      user("Unify onboarding across computers."),
      assistant("The wizard handles pairing and project import."),
      user("Merge when green."),
    ],
    options: { previousTitle: "Finish onboarding PR" },
    title: "Multi-Computer Onboarding",
    must: [/onboard|wizard/i, /unif|shared|multi|cross|computer|device/i],
    avoid: /merge|\bPR\b/i,
    rubric: "Keep the shared onboarding subject after the merge request.",
  },
  {
    id: "vague-opening",
    messages: [
      user("Fix this failing test."),
      assistant("The lazy thread feed test expects a full message before the client requests it."),
    ],
    options: { previousTitle: "Fix failing test" },
    title: "Lazy Thread Feed Test",
    must: [/feed/i, /test/i],
    rubric: "Recover the thread feed test from the answer.",
  },
  {
    id: "scope-change",
    messages: [
      user("Improve QR layout."),
      user("Change of plan. Fix pairing token expiry."),
      assistant("Token expires before redemption. " + "Implementation detail. ".repeat(800)),
      user("Ship it."),
    ],
    options: { previousTitle: "Improve QR layout" },
    title: "Pairing Token Expiration",
    must: [/pair|token/i, /expir/i],
    avoid: /layout/i,
    rubric: "Honor the switch to pairing expiry despite truncated context.",
  },
  {
    id: "outgrown-opening",
    messages: [
      user("Add a font picker."),
      user(
        "Remove the picker and redesign the entire website, including the header and all pages.",
      ),
      {
        ...user("Delegated task completed. Check the status of the database migration."),
        createdBy: "agent",
        creationSource: "server",
      },
      user("Also adjust footer links."),
    ],
    options: { previousTitle: "Add Font Picker" },
    title: "Website Redesign",
    must: [/site|web/i, /redesign|refresh|overhaul|revamp/i],
    avoid: /font|database|migration/i,
    rubric: "Name the broader site redesign. Ignore automated notices.",
  },
  {
    id: "review-umbrella",
    messages: [
      user("Review subagent monitoring risks."),
      assistant("The roster is stale. " + "Roster detail. ".repeat(800)),
      user("Fix the findings and babysit CI."),
    ],
    options: { previousTitle: "Review Subagent Monitoring Risks" },
    title: "Review Subagent Monitoring Risks",
    must: [/agent/i, /monitor/i],
    avoid: /roster|babysit/i,
    rubric: "Keep the monitoring review scope across follow-ups.",
  },
  {
    id: "long-opening",
    messages: [
      user(
        "Investigate Android pairing. " +
          "Connection logs. ".repeat(800) +
          " Preserve iOS pairing.",
      ),
    ],
    title: "Android Pairing",
    must: [/android/i, /pair/i],
    rubric: "Name Android pairing through the log noise.",
  },
  {
    id: "project-name",
    messages: [user("Acme init crashes on a missing config. Write a default config.")],
    options: { projectTitle: "Acme" },
    title: "Default Config on Init",
    must: [/config/i, /default|init/i],
    avoid: /acme/i,
    rubric: "Explain config initialization without repeating the project.",
  },
  {
    id: "custom-title-scheme",
    messages: [user("Forward relay chat to the lead agent.")],
    options: { instructions: 'Title every thread "Team | subject | status".' },
    title: "Core | Relay Chat Forwarding | Open",
    must: [/^[^|]+\|[^|]*relay[^|]*\|[^|]+$/i],
    rubric: "Use all three fields of the custom naming scheme.",
  },
  {
    id: "fork-direction",
    messages: [user("Now focus on Android reconnection.")],
    options: {
      forkSource: {
        title: "Relay Session Recovery",
        history: "We are fixing lost encrypted relay sessions.",
      },
    },
    title: "Android Relay Reconnection",
    must: [/android/i, /relay/i],
    avoid: /fork/i,
    rubric: "Combine the inherited relay subject and the Android direction.",
  },
];

export const titleCases = fixtures.map(({ id, messages, options, title, must, avoid, rubric }) =>
  textCase({
    id,
    rubric,
    reference: { title, needsRefinement: false },
    generate: (service, context) =>
      service.generateThreadTitle({
        ...context,
        ...(options?.previousTitle
          ? formatThreadTitleContext(messages)
          : { message: messages[0]!.text }),
        ...options,
      }),
    grade: (result) =>
      must.every((pattern) => pattern.test(result.title)) &&
      !avoid?.test(result.title) &&
      (!options?.previousTitle || !result.needsRefinement),
  }),
);
