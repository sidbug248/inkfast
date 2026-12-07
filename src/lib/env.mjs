// Settings from the environment. Each one is INKFAST_<name> now. The names from before the rename, RECEIPTS_<name>,
// still work, so a launcher or a script set up earlier keeps working. When both are set, the new name wins.
// Plain JavaScript with no imports, so the server, the scripts and the browser can all use it.

/**
 * @param {string} name The part after the prefix, like "DATA_DIR".
 * @param {Record<string, string | undefined>} [env]
 * @returns {string | undefined}
 */
export function envOf(name, env = process.env) {
  return env[`INKFAST_${name}`] ?? env[`RECEIPTS_${name}`];
}
