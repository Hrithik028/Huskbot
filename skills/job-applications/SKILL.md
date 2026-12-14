---
name: job-applications
description: "Find early-career roles on employer job boards, skip ones already in the person's application tracker, rank them against their experience, and prepare each application in the bot's own browser, stopping before Submit."
---

# Job applications

## Setup, once

Keep the settings in `job-applications.json` in your own folder, starting from `config.example.json` in this skill's folder. Ask the person only for what you can't find yourself:

- the employer boards to watch (`company`, `type` of ashby, greenhouse or lever, and the board `slug` from its jobs URL);
- their experience as `evidence` items (`name`, a one-line `fact`, and `keywords` that a listing would mention);
- their tracker: a Google Sheet read with a service account key file (`mode` sheets, `spreadsheet` URL, `tab`, `file`), or a CSV export (`mode` csv, `file`). The tracker needs Company, Role title, Job ref and Apply URL columns. Leave `tracker` out if they have none;
- how many roles a day (`maxRoles`, default 3), and the time and time zone for the daily run.

A key file is a secret: ask for it with request_credential, never in chat, and never copy it into memory.

## Finding roles

Run `node <skill root>/scan.mjs --config <your folder>/job-applications.json`. It prints JSON: the boards it read, any that failed, and `roles`, ranked best first, each with its link, the experience that matches it, the years asked for, and any work-rights or deadline lines. Roles already in the tracker, senior roles and ones outside Sydney, Melbourne, Brisbane or remote Australia are left out. A role the person turns down: `--dismiss <key>` hides it from later runs.

Report the roles as a short table (company, role, why it fits, deadline or work-rights notes, link). Say which boards failed rather than leaving them out silently. If the tracker could not be read, report that and recommend nothing, so you never suggest a role they already applied to.

For "every morning" or "daily", make it a routine at the time they gave, in their time zone, that runs the scan and reports the table.

## Applying

When the person picks a role, open its application page in your own browser, never theirs, so they can watch in your Computer tab.

- If the site wants a sign-in and you have a saved login for it, call fill_login there. Without one, call request_credential with credential_id "login" and the site, and end your turn. For a captcha, passkey or code you can't read, call request_sign_in and end your turn.
- Fill what you know from their profile, memory and the matching experience: name, email, phone, links, and short answers drafted from the evidence. Upload the resume file they gave you.
- Never invent facts, qualifications, work rights or dates. Leave anything you don't know empty and list it for them.
- **Never press the final Submit.** Stop on the last page and tell them it's ready to review in your Computer tab, with anything you left empty. They take control and submit.

After they say they submitted, add the role to their tracker if it's a sheet you can write to; otherwise remind them to log it, so the next scan skips it.
