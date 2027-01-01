import { writeFakeCli } from "@supaterm/provider-testing/fakeCli";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { SCENARIO_HOME } from "../e2e.config.ts";
import { runPromise, test, WEB } from "./supaterm.ts";

const ACTIVE = "octo-work";
const OTHER = "octo-personal";

test(
  "Hiding a provider's accounts also hides the one it is authenticated as",
  WEB,
  async ({ supaterm, app, browser, screen }) => {
    const status = {
      hosts: {
        "github.com": [ACTIVE, OTHER].map((login) => ({
          host: "github.com",
          state: "success",
          active: login === ACTIVE,
          login,
          tokenSource: "keyring",
          gitProtocol: "ssh",
        })),
      },
    };
    try {
      writeFakeCli({
        directory: `${SCENARIO_HOME}/bin`,
        name: "gh",
        source: `console.log(process.argv.includes("--version") ? "gh version 2.80.0" : JSON.stringify(${JSON.stringify(status)}));`,
      });
      await supaterm.open("/settings/source-control");
      await screen.getByRole("button", "Rescan server environment").tap();
      // Another signed-in provider's row has a button with the same name.
      const loginSelector =
        'div:has(> div > [aria-label="Toggle GitHub details"]) [aria-label="Toggle source control account visibility"]';
      const signedInAs = browser.locator(loginSelector);
      const captureAccounts = async (label: string) => {
        await browser.evaluate(async (selector) => {
          const login = document.querySelector(selector);
          if (!login) throw new Error("The signed-in account is missing");
          login.scrollIntoView({ block: "center", behavior: "instant" });
          await Promise.allSettled(login.getAnimations().map((animation) => animation.finished));
          return null;
        }, loginSelector);
        await app.screenshot(label);
      };
      await screen.getByRole("button", "Toggle GitHub details").tap();

      await screen.getByRole("button", "Reveal GitHub accounts").tap();
      await screen.getByRole("button", "Hide GitHub accounts").waitFor();
      await captureAccounts("accounts-revealed");
      await expect(signedInAs).toHaveText(ACTIVE);

      await screen.getByRole("button", "Hide GitHub accounts").tap();
      await expect(screen.getByText(ACTIVE)).toHaveCount(0);

      await signedInAs.tap();
      await expect(screen.getByText(ACTIVE)).toHaveCount(1);
      await screen.getByRole("button", "Hide GitHub accounts").tap();
      await expect(screen.getByText(ACTIVE)).toHaveCount(0);
      await captureAccounts("accounts-hidden");
    } finally {
      // Every scenario shares this server and its PATH, so the fake gh must not outlive this one.
      await runPromise(
        Effect.flatMap(FileSystem.FileSystem, (fs) =>
          Effect.forEach(
            ["gh", "gh-stub.mjs", "gh-env.json"],
            (name) => fs.remove(`${SCENARIO_HOME}/bin/${name}`, { force: true }),
            { discard: true },
          ),
        ),
      );
    }
  },
);
