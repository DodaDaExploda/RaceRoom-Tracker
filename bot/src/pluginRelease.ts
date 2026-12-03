import releaseNotes from '../release-notes.json';
import type { PluginReleaseNotes } from './types';

/**
 * Release notes bundled with the Worker. `npm run deploy` asks the newly
 * deployed Worker to announce this version once. Bump `version` together with
 * the plugin's AssemblyInfo.cs before building the matching DLL.
 */
export const PLUGIN_RELEASE: PluginReleaseNotes = releaseNotes;

/** Basic guard so a malformed release file cannot be announced. */
export function isValidPluginRelease(value: PluginReleaseNotes): boolean {
  return (
    /^\d+\.\d+\.\d+$/.test(value.version.trim()) &&
    value.releasedAt.trim().length > 0 &&
    value.summary.trim().length > 0 &&
    value.changes.length > 0 &&
    value.changes.every((change) => change.trim().length > 0)
  );
}
