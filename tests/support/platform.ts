// Where the suite runs. On Windows it runs in the Edge already on the machine, and the look tests compare against
// screenshots taken there. Anywhere else (a Mac, Linux, a CI runner) it runs in Playwright's own Chromium, and the look
// tests are skipped, not failed, because their screenshots are Windows ones. INKFAST_TEST_BROWSER=chromium tries the
// second way on Windows too.
export const pinnedLook = process.platform === "win32" && process.env.INKFAST_TEST_BROWSER !== "chromium";
