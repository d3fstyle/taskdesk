// Adding people to a shared server from the app (addperson.ts). An admin's own click only: an agent never adds a person.
//   GET  /api/people-admin        → { people, mesh, status, me }  (admins; me: who looks)
//   POST /api/people-admin {name, login?, admin?} → { rid, id }  (admins; login only on a Tailscale server)
//   POST /api/people-admin/:id {admin} → { id, admin }  a person's role (never your own, never the last admin)
//   DELETE /api/people-admin/:id → { id, name, rid?, stopped, paused, devices, note? }  remove from the server
//                                   (never yourself, never the last admin; removeperson.ts says what goes and stays)
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { Router } from './router.ts';
import { json, readBody, route } from './router.ts';
import { isAdmin } from '../authz.ts';
import { isMultiplayer, listPeople, setAdmin } from '../people.ts';
import { meshConfig } from '../mesh.ts';
import { addStatus, checkNewPerson, checkRemove, checkRoleChange, writeRequest } from '../addperson.ts';
import { removePerson } from '../removeperson.ts';

/** The ids of people removed earlier whose home stays as an archive (/home/td-<id>, scripts/remove-person.sh): a new
 *  person never gets one of them (and so never the files in it); "Ana" then becomes ana-2. Taken ids only, no name. */
function archivedIds(): { id: string; name: string }[] {
  const now = new Set(listPeople().map((p) => p.id));
  let homes: string[] = [];
  try {
    homes = fs.readdirSync(process.env.TASKDESK_PEOPLE_HOME ?? '/home');
  } catch {
    /* no homes to read */
  }
  return homes.flatMap((h) => {
    const id = /^td-([a-z][a-z0-9-]{0,29})$/.exec(h)?.[1];
    return id && !now.has(id) ? [{ id, name: '' }] : [];
  });
}

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[0] !== 'api' || parts[1] !== 'people-admin' || (parts.length !== 2 && parts.length !== 3)) return false;
    if (!isMultiplayer()) return json(res, 404, { error: 'People are for a shared server.' });
    if (!isAdmin(ctx) || ctx.actor.kind === 'agent' || ctx.via) return json(res, 403, { error: 'Only an admin adds people, with their own click.' });
    if (parts.length === 3) {
      // A person's own click only: the rules below are about who clicks (never yourself), so a person must click.
      if (!ctx.person || ctx.actor.kind !== 'person' || ctx.actor.person !== ctx.person) return json(res, 403, { error: 'Only an admin changes people, with their own click.' });
      const id = parts[2];
      const members = listPeople().map((p) => ({ id: p.id, admin: p.admin }));
      const known = members.some((p) => p.id === id);
      if (method === 'POST') {
        const body = (await readBody(req, 1024)) as { admin?: unknown };
        if (typeof body.admin !== 'boolean') return json(res, 400, { error: 'Say admin: true or false.' });
        const why = checkRoleChange(ctx.person, id, body.admin, members);
        if (why) return json(res, known ? 409 : 404, { error: why });
        const p = setAdmin(id, body.admin);
        if (!p) return json(res, 500, { error: 'Taskdesk could not change people.json.' });
        return json(res, 200, { id: p.id, admin: p.admin });
      }
      if (method === 'DELETE') {
        const why = checkRemove(ctx.person, id, members);
        if (why) return json(res, known ? 409 : 404, { error: why });
        const r = await removePerson(id);
        if (!r.ok) return json(res, r.status, { error: r.error });
        const { ok: _ok, ...out } = r;
        return json(res, 200, out);
      }
      return false;
    }
    const mesh = !!meshConfig();
    if (method === 'GET') {
      const people = listPeople().map((p) => ({ id: p.id, name: p.name, admin: p.admin, login: p.logins[0] ?? '' }));
      return json(res, 200, { people, mesh, status: addStatus(), ...(ctx.person ? { me: ctx.person } : {}) });
    }
    if (method === 'POST') {
      const body = (await readBody(req, 4096)) as { name?: unknown; login?: unknown; admin?: unknown };
      const status = addStatus();
      if (!status.installed) return json(res, 409, { error: 'This server cannot add people from the app yet: an admin runs scripts/install-server.sh once.' });
      // A run that never ended (the machine restarted under it) does not block for ever.
      if (status.state === 'running' && Date.now() - (status.at ?? 0) < 30 * 60_000) return json(res, 409, { error: 'Another person is being added. Wait until it is done.' });
      const rid = crypto.randomBytes(8).toString('hex');
      const checked = checkNewPerson(
        { name: String(body.name ?? ''), login: typeof body.login === 'string' ? body.login : undefined, admin: body.admin === true },
        [...listPeople().map((p) => ({ id: p.id, name: p.name, logins: p.logins })), ...archivedIds()],
        mesh,
        rid,
      );
      if (!checked.ok) return json(res, 400, { error: checked.error });
      try {
        writeRequest(checked.request);
      } catch (e) {
        return json(res, 409, { error: (e as Error).message });
      }
      return json(res, 200, { rid, id: checked.request.id });
    }
    return false;
  });
}
