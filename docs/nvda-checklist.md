# Listening to Inkfast with NVDA

A checklist anyone can follow, with no setup beyond NVDA itself. It takes about 55 minutes, mostly on Larkmoor, the sample company. The times beside each part add up to that.

Write down anything you hear that is wrong, confusing, repeated or missing, with the screen and the step number. The form at the end is one way to do it. Each line you send back becomes a test where it can.

## Before you start (5 minutes)

1. Install NVDA from nvaccess.org. It's free.
2. Open NVDA's menu with Insert+N, then Tools, then Speech viewer. It shows everything NVDA says, so you can read it back and copy it.
3. Start Inkfast with `start-inkfast.cmd` and open it in Edge. At the bottom of any screen, choose "Look around with Larkmoor".
4. Keys you'll use: Insert is the NVDA key. H and Shift+H go to the next and previous heading. D goes to the next landmark. K is the next link, B the next button, F the next form field. Tab moves between controls. Insert+Space switches between browse and focus mode. Ctrl stops speech. Insert+Down arrow reads from where you are.
5. Expect this: Inkfast's single-letter shortcuts share keys with NVDA. In browse mode NVDA wins. That isn't a failure. Check them in focus mode instead.
6. If something goes wrong partway, "Reset the sample data" at the bottom of the screen puts Larkmoor back as it was.

## 1. This week (5 minutes)

1. Insert+T reads the page title. It should name the screen and Inkfast.
2. The first Tab says "Skip to main content". Enter takes you into the page.
3. Press D a few times. You should hear a banner, a navigation called Main, the main area, and content info.
4. On the tabs, This week says "current page".
5. Press 1. The heading is the answer, and the question before it reads as plain text.
6. Arrow down past the answer. You hear one line saying that receipts rebuilt from a stalled pilot aren't counted here, with a link to Pilot rescue.
7. Tab along the rail. Each ticket is one link, and its status and tier are spoken as words, never only as a shape.
8. Stalled or over-budget work says so in words.
9. In focus mode, press the question mark. The shortcut list opens, says its title, and Escape closes it.

## 2. A receipt (5 minutes)

1. Open Holiday demand forecast. Heading 1 is its title.
2. Plain language is on for someone new. Tab to "Plain language". It says it's a switch and that it's on.
3. Arrow down the fields. Each label is read before its value, in plain words.
4. Go back to the switch and press Space. You hear it turn off, and the labels change to Work, Sources and so on.
5. The tier is a word: High, Medium or Low.
6. Each source says "Checked by" someone, or "Not checked yet".
7. On a computer without a phone's vibration, there is no "Stamp vibration" switch at all. You shouldn't hear one.

## 3. The stamp (5 minutes)

1. On Holiday demand forecast, Tab to "Who is signing". It's a labeled list. Pick Priya Raman.
2. Fill in what happens next, who owns it and when.
3. Press Enter on "Approve and stamp". You should hear one announcement, once: "Stamped. Approved by Priya Raman on" a date, then what's next and who owns it.
4. No sound plays. Sound is off until you turn it on.
5. Press Tab. Focus carries on from where you were, not from the top of the page.
6. Reset the sample. Turn off Windows animation effects (Settings, Accessibility, Visual effects) and stamp again. The stamp appears without moving, and you hear the same announcement. Turn the effects back on afterwards if you like.

## 4. Pilot rescue (15 minutes)

On Larkmoor first:

1. Go to Pilot rescue in the Main navigation. It says "current page".
2. Heading 1 is the answer about the stalled pilot, and the reasons follow as plain text.
3. Arrow down the crumpled receipt. Each torn place says "Missing" and what's missing, as words.
4. Press "Start the rescue". You hear one announcement, with how many fixes there are. Each taped fix is read as a sentence, and the torn words under it are not read as well.

A real rescue can't be started on sample data, so the rest uses a test desk of its own. Your own desk isn't touched.

5. Close Inkfast. Open Command Prompt in the Inkfast folder and type these two lines, pressing Enter after each:
   `set INKFAST_DATA_DIR=desk-data-test\nvda`
   `node scripts\start.mjs --open`
6. Setup opens. Name a company and add one person who can sign.
7. On Pilot rescue, bring in the folder `tests\fixtures\invoice-pilot`, then press "Start the rescue" on its report. You hear who owns it, and the dates of week 1. Week 1 starts today.
8. Find "Four weeks to a go or no-go" with H. Each week says its dates and who owns it.
9. Press "Write the go or no-go". The heading asks the question, and Pilot rescue still says "current page".
10. Press "Save the decision" with nothing filled in. You hear that things need another look and nothing was saved, and focus lands on the first box with a problem. Each box's problem is read when you reach it.
11. Choose No-go, write a reason, pick who is writing it, and tick that the report was read. Save. You land on the new receipt, and its heading says what it is.
12. When you're done, close Inkfast and start it the usual way. The test desk stays in `desk-data-test\nvda` until you delete that folder.

## 5. Setup (10 minutes)

1. Go to Setup. Press H to hear its parts: the company, the people, the policy, sharing and backups.
2. On the people table, each row's buttons say whose they are, like "Fix name or role of" a name.
3. Fix the name of someone who hasn't signed anything. When you save, you hear the new name, and how many unsigned receipts took the new name too.
4. Try to fix the name of someone who has signed something. You hear why it can't change and what to do instead, and focus goes back to the name box.
5. Find "Share verify links on your network?" with H. Tab to the switch. It says it's a switch, that it's off, and then reads the line under it: off, a verify link opens only on this computer.
6. Press Space to turn it on. The line under it changes, and you hear that verify links are open on your network, at an address.
7. Press D. The first landmark is now "On your network", and it says sharing is on, before the banner. Go to another screen and check it's there too.
8. Come back and turn sharing off. The line says off, and the "On your network" landmark is gone.

## 6. The verify page (5 minutes)

1. On a stamped receipt, copy the verify link. Open it in a new InPrivate window, the way a client would.
2. Heading 1 is the verdict, and it's the first thing you hear after the title.
3. There's no desk navigation. Press D to find the main area.
4. Private parts say "Hidden by Larkmoor Provisions" and never their value.
5. Tab to "Hold it to the light" and press Enter. It says pressed, then reads the watermark sentence with the fingerprint. Enter again turns it off.
6. Change the last letter of the fingerprint in the address and reload. You hear No, and which part didn't match, with nothing private.
7. Open the link of a withdrawn receipt. It says it was withdrawn, and why.

## What to send back (5 minutes)

One line per thing you noticed, in this shape:

| Part and step | What you heard | What you expected |
|---|---|---|
| 5.6 | "switch, not checked" and nothing else | that verify links are open, and where |

Also say which NVDA version and which Edge version you used (NVDA menu, Help, About; Edge, Settings, About). If everything sounded right, say that too. It's worth knowing.
