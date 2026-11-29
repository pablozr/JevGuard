import type { HostDetection } from "@jevguard/node-infra";
import { JEVGUARD_PLUGIN_SPEC } from "../opencode-config/entry";
import type { InstallFailureReason, InstallTarget } from "../opencode-config/types";

export const MANUAL_INSTALL_SNIPPET = `{ "plugins": ["${JEVGUARD_PLUGIN_SPEC}"] }`;

export function describeInstallInstalled(target: InstallTarget, path: string): string {
  return `Registered JevGuard ${JEVGUARD_PLUGIN_SPEC} for the ${target} target in ${path}. Restart OpenCode to load it.`;
}

export function describeInstallUpdated(target: InstallTarget, path: string, from: string): string {
  return `Updated the JevGuard entry for the ${target} target in ${path} from ${from} to ${JEVGUARD_PLUGIN_SPEC}. Restart OpenCode to load it.`;
}

export function describeInstallAlreadyInstalled(target: InstallTarget, path: string): string {
  return `JevGuard ${JEVGUARD_PLUGIN_SPEC} is already registered for the ${target} target in ${path}.`;
}

export function describeInstallAborted(path: string): string {
  return `Install cancelled. ${path} was not changed.`;
}

/**
 * Why a registration was refused: the version that answered, the range JevGuard
 * supports, the newest supported line and how to pin it. Closed codes and versions
 * only, never file contents.
 */
export function describeInstallVersionUnsupported(detection: HostDetection): readonly string[] {
  const version = detection.version ?? "unknown";
  const latest =
    detection.latestSupported === undefined
      ? ""
      : `, latest supported ${detection.latestSupported}`;
  const pin = detection.pinCommand === undefined ? "" : ` Pin one with: ${detection.pinCommand}`;

  return [
    `OpenCode ${version} is not supported: JevGuard needs ${detection.supportedRange}${latest}. Nothing was changed.`,
    `Upgrade OpenCode and run jevguard install again.${pin}`,
  ];
}

/** The install went ahead without knowing which OpenCode will load it. */
export function describeInstallVersionUnconfirmed(): string {
  return "Could not confirm the OpenCode version; run `jevguard doctor` after restarting OpenCode.";
}

export function describeInstallFailure(reason: InstallFailureReason, path: string): string {
  switch (reason) {
    case "NOT_A_TTY":
      return manualSnippetFailure(`${path} cannot be confirmed without an interactive terminal.`);
    case "UNSUPPORTED_JSONC":
      return manualSnippetFailure(
        `${path} is absent, but a sibling opencode.jsonc exists. JevGuard never edits .jsonc files.`,
      );
    case "INVALID_JSON":
      return manualSnippetFailure(`Could not parse ${path} as JSON.`);
    case "INVALID_CONFIG_SHAPE":
      return manualSnippetFailure(
        `The plugins list in ${path} is not an array of package entries, so JevGuard did not change it.`,
      );
    case "READ_FAILURE":
      return `Could not read ${path}. Check the file permissions and try again.`;
    case "WRITE_FAILURE":
      return `Could not write ${path}. Check the file permissions and try again.`;
  }
}

function manualSnippetFailure(message: string): string {
  return [message, "Add this to the plugins array manually:", MANUAL_INSTALL_SNIPPET].join("\n");
}
