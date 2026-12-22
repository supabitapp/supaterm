import { Check, ICON_SVG_ROOT_ATTRIBUTES, iconSvgElements, X } from "@supaterm/icons/nodes";
import { providerAuthReturnUrl } from "@supaterm/shared/providerAuthReturnUrl";
import { rawAsset } from "../rawAsset.ts";

const template = rawAsset("provider/codexAuthCallback.raw.html");

export const codexAuthReturnUrl = providerAuthReturnUrl;

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/gu,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!,
  );

export function codexAuthCallbackPage(
  success: boolean,
  returnUrl: string | undefined,
  nonce: string,
) {
  const destination = codexAuthReturnUrl(returnUrl);
  const title = success ? "You're signed in" : "Sign-in couldn't finish";
  const description = success
    ? destination
      ? "Returning to Supaterm. You're ready to continue."
      : "Return to Supaterm to continue. You can close this tab."
    : "Return to Supaterm and try signing in again.";
  const values: Record<string, string> = {
    title: escapeHtml(title),
    description,
    nonce: escapeHtml(nonce),
    status: success ? "success" : "failure",
    iconattributes: ICON_SVG_ROOT_ATTRIBUTES,
    icon: iconSvgElements(success ? Check : X),
    refresh:
      success && destination
        ? `<meta http-equiv="refresh" content="1;url=${escapeHtml(destination)}">`
        : "",
    link: destination ? `<a href="${escapeHtml(destination)}">Return to Supaterm</a>` : "",
  };
  return template.replace(/__([a-z]+)__/g, (_, key: string) => values[key]!);
}
