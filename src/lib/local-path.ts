// Telling a file on this computer from a web link or a plain name. Pure, so the form and the engine agree.

/** C:\Finance\q3.xlsx, \\server\share\q3.xlsx, file:///C:/Finance/q3.xlsx, /Users/sam/q3.xlsx and the like. */
export function looksLikePath(text: string): boolean {
  const value = text.trim();
  return /^[a-z]:[\\/]/i.test(value) || /^\\\\[^\\]+\\[^\\]+/.test(value) || /^file:\/\//i.test(value) || /^\/(Users|home|Volumes|mnt|media|opt|srv|var|tmp)\//.test(value);
}

/**
 * A file on another computer: a network share (\\server\share\file) or a file:// address that names a host.
 * Opening one makes Windows contact that computer and send it this computer's sign-in, so Inkfast never opens one
 * an agent named, and asks a person first. A drive letter mapped to a share (like Z:) can't be told apart from a
 * local drive by its name, so it isn't caught here.
 */
export function isNetworkPath(text: string): boolean {
  const value = text.trim();
  if (/^file:\/\//i.test(value)) {
    try {
      const host = new URL(value).hostname.toLowerCase();
      return host !== "" && host !== "localhost";
    } catch {
      return true;
    }
  }
  // \\?\C:\ and \\.\C:\ are this computer's own drives, written the long way. Any other \\ path names a computer.
  if (/^[\\/]{2}[?.][\\/][a-z]:[\\/]/i.test(value)) return false;
  return /^[\\/]{2}/.test(value);
}

/** A file:// address as the path it names. Anything else comes back trimmed. */
export function toPath(text: string): string {
  const value = text.trim();
  if (!/^file:\/\//i.test(value)) return value;
  try {
    const url = new URL(value);
    const path = decodeURIComponent(url.pathname);
    // file:///C:/x becomes C:\x on Windows-style paths; file:///Users/x stays /Users/x.
    return /^\/[a-z]:\//i.test(path) ? path.slice(1).replace(/\//g, "\\") : url.host ? `\\\\${url.host}${path.replace(/\//g, "\\")}` : path;
  } catch {
    return value;
  }
}

/** The file's own name, for a source's title. */
export const fileNameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
