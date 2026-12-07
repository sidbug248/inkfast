// npm run backup               Backs up your desk into desk-data/backups and keeps the last 10.
// npm run backup -- --list     Lists the backups on hand.
// npm run backup -- --restore <name>
//                              Puts the desk back as it was in that backup. Takes one more backup first,
//                              so it can be undone. Safe while Inkfast is running.
import { backUpDesk, listBackups, restoreDesk } from "../src/engine/backup.mjs";

const args = process.argv.slice(2);
const size = (bytes) => `${(bytes / 1024).toFixed(0)} KB`;

try {
  if (args[0] === "--list") {
    const backups = listBackups();
    if (!backups.length) console.log("No backups yet. Run npm run backup to make the first one.");
    for (const backup of backups) console.log(`${backup.name}  ${size(backup.size)}${backup.beforeRestore ? "  made just before a restore" : ""}`);
  } else if (args[0] === "--restore") {
    if (!args[1]) throw new Error("Say which backup. Run npm run backup -- --list to see them.");
    const { restored, safetyCopy } = await restoreDesk(args[1]);
    console.log(`Your desk is back as it was in ${restored}.`);
    console.log(`How it looked a moment ago is saved as ${safetyCopy}, in case you want it back.`);
  } else if (args.length) {
    throw new Error("Use no options to back up, --list to list, or --restore <name> to restore.");
  } else {
    const made = await backUpDesk();
    console.log(`Backed up your desk: desk-data/backups/${made.name} (${size(made.size)}).`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
