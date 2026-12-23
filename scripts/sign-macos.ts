import { sign as signApplication, type SignOptions } from "@electron/osx-sign";

export default async function sign(options: SignOptions): Promise<void> {
  // The updater only installs a build that satisfies the running app's designated requirement.
  // Releases accept both Apple teams; other builds keep codesign's default for their own identity.
  const requirements = process.env.SUPATERM_MACOS_DESIGNATED_REQUIREMENT;
  await signApplication({
    ...options,
    batchCodesignCalls: true,
    optionsForFile: (file, context) => ({
      ...options.optionsForFile?.(file, context),
      ...(requirements && file === options.app ? { requirements } : {}),
    }),
  });
}
