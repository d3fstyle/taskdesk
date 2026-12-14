---
paths:
  - "server/addperson.ts"
  - "server/routes/peopleadmin.ts"
  - "server/addperson.test.ts"
  - "scripts/server/people-request.sh"
  - "deploy/taskdesk-people.path"
  - "deploy/taskdesk-people.service"
  - "web/People.tsx"
  - "server/removeperson.ts"
  - "scripts/remove-person.sh"
  - "ios/Taskdesk/PeopleView.swift"
---

Add a person from the app (multiplayer, admin only): Settings › Team (`web/People.tsx`, `GET`/`POST /api/people-admin` in `server/routes/peopleadmin.ts`; the person's own click only, agents get 403).

- The service runs unprivileged. `server/addperson.ts` checks the input (`checkNewPerson`) and writes `<data>/people/request.json`; `deploy/taskdesk-people.path` starts `deploy/taskdesk-people.service` (root, oneshot), which runs `scripts/server/people-request.sh`.
- The root script treats the request as untrusted: reads it with `dd iflag=nofollow,nonblock`, deletes it at once, checks every field again, then runs `add-person.sh`, then `TASKDESK_MULTIPLAYER=1 install-server.sh` (the service restarts once; the helper runs in its own unit, so it survives that), and on a Taskdesk network `mesh.sh --join <id> --raw` for the one-time code (30 min).
- Status and invite link come back through `/var/lib/taskdesk-people/status.json` (root-owned; `TASKDESK_PEOPLE_STATUS`), the log in `last.log` next to it; a failed run shows the last log lines.
- The id comes from the name (`idFromName`): ASCII letters, digits and dashes; letters NFKD does not split (ı, ø, æ, ł, đ, þ, ß, …) are spelled first by `spellLetters` (`kit/lib/letters.mjs`, also used by the folder `slug` in `server/folderpick.ts` and the kit's `slug`), so "Akıncı" gives `akinci`, not `ak-nc`.
- On a Taskdesk network the login is `<id>@taskdesk.invalid`; on a Tailscale server the admin types the person's Tailscale login.
- `install-server.sh` installs the path unit (multiplayer only); a server needs one `update-server.sh`/`install-server.sh` run after this change.
- Tests `server/addperson.test.ts` run the real shell script with stand-ins for `add-person.sh`, `install-server.sh` and `mesh.sh`.

Role and remove (Settings › Team, each person's row; web `People.tsx`, iPhone `PeopleView.swift`, Android `PeoplePage`/`PersonRow` in `SettingsSections.kt`):

- Each row shows the role as a badge (Admin / Member; the login of a Tailscale server in the row's ⓘ, no grey second line) and, for the others, a ⋯ menu (`RowMenu menu`): Make admin / Make member, Remove from server…. Remove asks once more inside the list (the row expands: one sentence, Cancel, a red Remove; Esc cancels), no dialog.
- Guard rails, enforced by the route (`server/routes/peopleadmin.ts`, pure checks `checkRoleChange`/`checkRemove` in `server/addperson.ts`): an admin's own click (`actor.kind === 'person'`, never an agent or `via`), never your own row (also not your own role: another admin does it), never the last admin. `GET` returns `me` so the apps hide the menu on your own row. The phone listener allows `POST`/`DELETE /api/people-admin/<id>` (`server/mobile.ts`).
- Role: `POST /api/people-admin/<id> {admin}`. The flag lives only in `people.json`, which the service writes (`setAdmin` in `server/people.ts`, like `renamePerson`); no root needed, effective at once.
- Remove: `DELETE /api/people-admin/<id>` (`server/removeperson.ts`). The service at once takes the person out of `people.json` (`dropPerson`; `onPersonRemoved` closes their open app windows in `index.ts`), stops their working tasks, pauses their scheduled jobs, deletes their phone token (`dropMobileToken`) and their Taskdesk network devices and Headscale user (`removePersonDevices` in `server/mesh.ts`), then leaves `{kind: "remove", rid, id, name}` in the same request file. `people-request.sh` refuses it unless the id is no longer in `people.json` and `td-<id>` is on `/etc/taskdesk/people.allow`, then runs `scripts/remove-person.sh <id>`: gateway stopped and disabled, off `people.allow`/`kit.people`/`people.sudo`, Taskdesk's `/etc/sudoers.d/td-<id>` deleted, linger off, every process of the user ended (by uid), the user locked; on a network server the devices again. No service restart (only a run by hand that still found the person in `people.json` restarts it). Kept: tasks and chats, `/home/td-<id>` and the locked user (`sudo userdel -r td-<id>` by hand). The status file then has `kind: "remove"`; the apps show "Removing {name} did not finish." instead of the add's failure.
- A new person never gets an archived home: the add route counts `/home/td-*` (`TASKDESK_PEOPLE_HOME`) as taken ids (`ana-2`), and `people-request.sh` refuses an add whose `td-<id>` user or home exists.
- Tests: `server/addperson.test.ts` (guards, the remove request through the real root script, a dry run of `remove-person.sh`), `server/authz.test.ts` ("Settings › Team changes people"), `server/mesh.test.ts`, `server/mobileallow.test.ts`.
