import { sign as signApplication, type SignOptions } from "@electron/osx-sign";

// The updater only installs a build that satisfies the running app's designated requirement, and
// codesign's default names one team. Accepting both lets installs follow a change of signing team.
const designatedRequirement =
  '=designated => identifier "com.supaterm.desktop" and anchor apple generic' +
  " and certificate 1[field.1.2.840.113635.100.6.2.6] exists" +
  " and certificate leaf[field.1.2.840.113635.100.6.1.13] exists" +
  ' and (certificate leaf[subject.OU] = "9ZLSJ2GN2B" or certificate leaf[subject.OU] = "48P5P2982K")';

export default async function sign(options: SignOptions): Promise<void> {
  await signApplication({
    ...options,
    batchCodesignCalls: true,
    optionsForFile: (file, context) => ({
      ...options.optionsForFile?.(file, context),
      ...(file === options.app ? { requirements: designatedRequirement } : {}),
    }),
  });
}
