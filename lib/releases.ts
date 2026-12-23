const repository = 'MMDBadCoder/vira-extension';
export const releaseCheckInterval = 24 * 60 * 60 * 1000;
export type Release = { version: string; download: string };

function versionParts(version: string) {
  return /^\d+\.\d+\.\d+$/.test(version) ? version.split('.').map(Number) : [];
}

export function newerRelease(installed: string, candidate: unknown): Release | undefined {
  if (typeof candidate !== 'string') return;
  const version = candidate.replace(/^v/, '');
  const current = versionParts(installed);
  const latest = versionParts(version);
  if (current.length !== 3 || latest.length !== 3) return;
  const difference = latest.findIndex((part, index) => part !== current[index]);
  if (difference < 0 || latest[difference]! <= current[difference]!) return;
  return { version, download: `https://github.com/${repository}/releases/download/v${version}/vira-extension-${version}-chrome.zip` };
}

export async function fetchReleaseTag() {
  const response = await fetch(`https://api.github.com/repos/${repository}/releases/latest`, {
    credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (!response.ok) throw new Error('Release check failed');
  const data = await response.json();
  if (typeof data?.tag_name !== 'string' || !Array.isArray(data.assets)) return;
  const version = data.tag_name.replace(/^v/, '');
  if (versionParts(version).length !== 3 || data.tag_name !== 'v' + version ||
      !data.assets.some((asset: { name?: string } | null) => asset?.name === `vira-extension-${version}-chrome.zip`)) return;
  return data.tag_name as string;
}
