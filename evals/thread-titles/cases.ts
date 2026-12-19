import {
  formatThreadTitleContext,
  type ThreadTitleMessage,
} from "@supaterm/provider-core/server/threadTitleContext";
import type { ThreadTitlePromptInput } from "@supaterm/provider-core/server/textGenerationPrompts";
import { guestMessageForAgent } from "../../apps/server/src/orchestration-v2/GuestShareDecider.ts";
import { textCase } from "../text.ts";

const user = (text: string): ThreadTitleMessage => ({ role: "user", text });
const assistant = (text: string): ThreadTitleMessage => ({ role: "assistant", text });
const chart = "[Format chart labels](supaterm-context://v1/thread/chart)";
const siteRequests = [
  "Let's go for whiter text and pull everything in. One column instead of two.",
  "Fix the gap after the artists line. Add icons next to the role titles, and add my new job to the roles.",
  "The heatmaps are from my own heat repo, reuse its endpoints for the activity data.",
  "Bring the underlines low enough across the whole site that descenders don't break them.",
  "Let's do text only, but add tooltips with an icon and a short blurb. Use them for the experience rows too.",
  "Horizontal rules should be flat lines with rounded ends.",
  "Gallery layout can be a bento grid with titles on hover.",
  "You can remove the font picker, just Geist now. The copy email transition is bad too.",
  "Add a link and hover for the university. Too much spacing at the bottom of each section.",
  "Make the hover states on the activity squares more interesting. They should turn into random shapes and pop when clicked.",
  "Something looks weird when you close images from the lightbox, like they swap with a different element.",
  "Move the roles to the right where the dates are now, and drop the 'now' label.",
  "We need to rework the og:image embed to match the new style.",
  "Give me some options for the tagline.",
  "There's still flashing when the lightbox closes. Get a reviewer to judge it and make it look great.",
  "Update the bio: I'm graduating in June and working on agent experience now.",
];
const SITE_REQUEST_DETAIL =
  "Check it at mobile, tablet and desktop widths, keep keyboard focus and reduced motion working, keep the spacing consistent with the rest of the site, and do not touch sections I did not mention. Update the preview so I can compare it with the deployed site, and tell me anything you had to change elsewhere.";
const detailedRequest = (text: string) => `${text} ${SITE_REQUEST_DETAIL} ${SITE_REQUEST_DETAIL}`;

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
  // Guest links: the agent text of a guest's message opens with a line naming the guest.
  ...(["directly", "by the owner"] as const).map((sent) => ({
    id: `guest-message-${sent === "directly" ? "direct" : "approved"}`,
    messages: [
      user(
        guestMessageForAgent(
          "Sam",
          "The cart total is off by a cent on some orders. Find out why and fix it.",
          sent,
        ),
      ),
    ],
    title: "Cart Total Rounding",
    must: [/cart|total|order/i],
    avoid: /guest|\bsam\b/i,
    rubric: "Name the cart total bug. Who sent the message is incidental.",
  })),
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
    id: "outgrown-opening-detailed",
    messages: [
      user("Add a sans serif font picker to the site."),
      ...siteRequests.flatMap((text) => [user(detailedRequest(text)), assistant("Done.")]),
      {
        ...user("Delegated task completed. Use task_status for the result."),
        createdBy: "agent",
        creationSource: "server",
      },
      user("/compact"),
      user(
        detailedRequest(
          "Drop the song trading description and link to the original streaming service.",
        ),
      ),
    ],
    options: { previousTitle: "Add Font Picker", projectTitle: "Homepage" },
    title: "Personal Site Redesign",
    must: [/site|web|portfolio/i, /redesign|refresh|overhaul|revamp|update/i],
    avoid: /font|song|delegat/i,
    rubric: "Recover the site redesign across detailed requests that overflow the title context.",
  },
  {
    id: "research",
    messages: [
      user("How can we improve thread title generation in Supaterm?"),
      assistant("Prioritize user messages, refine vague titles once and resolve PR subjects."),
      user("Make these changes and file a PR. Babysit until everything is green."),
    ],
    options: { previousTitle: "Research title generation improvements" },
    title: "Improve Thread Title Generation",
    must: [/title/i, /generat|improv|refin/i],
    avoid: /babysit|\bPR\b|pull request/i,
    rubric: "Retain the research subject through implementation and PR follow-up.",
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
    id: "verbose-comparison",
    messages: [
      user(
        "Compare the undo history in AcmeEdit with how other editors handle it. Give me a detailed analysis.",
      ),
    ],
    options: {
      projectTitle: "AcmeEdit",
      previousTitle: "AcmeEdit Competitor Undo History Comparison",
    },
    title: "Undo history vs other editors",
    must: [/undo/i, /editor|compar|\bvs\b/i],
    avoid: /acme|analysis/i,
    rubric:
      "Use a short sentence-case title that keeps both undo history and the comparison with other editors recognizable. Drop AcmeEdit and the request for an analysis.",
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
