// Settings › Team (admins of a shared server): who is on this server, and adding a person. The service cannot create
// Linux users (it never gets root), so the click leaves a request that a root unit carries out (server/addperson.ts,
// scripts/server/people-request.sh): the Linux user, the connector gateway, then the service restarts once. On a
// Taskdesk network server the page then shows the new person's first invite link (valid 30 minutes), which you send them.
//
// Each person's row: their role as a badge and, for the others, a ⋯ menu (Make admin / Make member, Remove from
// server…). Remove asks once more inside the row. The server enforces the same rules (routes/peopleadmin.ts): an
// admin's own click, never their own row, never the last admin.
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { api, type PeopleAdmin } from "./api.ts";
import { SetGroup, SetRow, SetSwitch, SetTitle } from "./Settings.tsx";
import { Avatar } from "./Team.tsx";
import { RowMenu, rowMenuOpen, type Item } from "./RowMenu.tsx";
import { Badge, Button, Notice, SkeletonRows } from "./ui.tsx";
import { Input } from "./components/ui/input.tsx";
import { useT } from "./i18n.ts";

export function PeoplePage({ flash }: { flash: (text: string) => void }) {
  const tr = useT();
  const [data, setData] = useState<PeopleAdmin | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [login, setLogin] = useState("");
  const [admin, setAdmin] = useState(false);
  const [busy, setBusy] = useState(false);
  // The person added in this session: its invite link stays on the page until it is closed.
  const [shown, setShown] = useState<{ id: string; name: string; code?: string } | null>(null);
  const waiting = useRef<string | null>(null);
  // The row whose Remove waits for its confirm (inline, in the row: no dialog), and a role change or removal running.
  const [confirming, setConfirming] = useState<string | null>(null);
  const [acting, setActing] = useState(false);
  const confirmRef = useRef<HTMLDivElement>(null);
  // The confirm takes the focus (Cancel, the safe choice; the ⋯ menu leaves it, `movesFocus`): Esc and Enter then act
  // on the confirm.
  // The menu keeps the focus inside it until it is gone (it fades out), so the confirm takes it right after.
  useEffect(() => {
    if (!confirming) return;
    let tries = 0;
    const t = setInterval(() => {
      if (rowMenuOpen() && ++tries < 50) return;
      clearInterval(t);
      confirmRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    }, 20);
    return () => clearInterval(t);
  }, [confirming]);

  const load = useCallback(() => {
    api
      .peopleAdmin()
      .then((r) => {
        setData(r);
        setError("");
        const st = r.status;
        if (waiting.current && st.rid === waiting.current && st.state === "done") {
          waiting.current = null;
          setBusy(false);
          setShown({ id: st.id ?? "", name: st.name ?? "", code: st.code });
          flash(tr("{name} added", { name: st.name ?? "" }));
        } else if (waiting.current && st.rid === waiting.current && st.state === "failed") {
          waiting.current = null;
          setBusy(false);
        }
      })
      // The service restarts once while the new person is set up: keep waiting, the next try gets through.
      .catch((e) => !waiting.current && setError((e as Error).message));
  }, [flash, tr]);
  useEffect(load, [load]);
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(load, 2500);
    return () => clearInterval(t);
  }, [busy, load]);

  const add = async () => {
    setError("");
    setShown(null);
    setBusy(true);
    try {
      const r = await api.addPerson({ name, ...(data?.mesh ? {} : { login }), admin });
      waiting.current = r.rid;
      setName("");
      setLogin("");
      setAdmin(false);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  // A person's role: written at once (the admin flag lives in people.json, which the service writes).
  const setRole = async (id: string, admin: boolean) => {
    setError("");
    setActing(true);
    try {
      const r = await api.setPersonAdmin(id, admin);
      const name = data?.people.find((p) => p.id === id)?.name ?? id;
      flash(r.admin ? tr("{name} is an admin now", { name }) : tr("{name} is a member now", { name }));
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setActing(false);
    }
  };
  // Remove from server: the service ends the access at once; root finishes the rest (gateway, Linux user) in seconds.
  const remove = async (id: string, name: string) => {
    setError("");
    setActing(true);
    try {
      const r = await api.removePerson(id);
      setConfirming(null);
      if (r.note) setError(r.note);
      flash(tr("{name} removed", { name }));
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setActing(false);
    }
  };

  const st = data?.status;
  const failed = st?.state === "failed" && !busy && st.kind !== "remove" ? st : null;
  const lastRemove = st?.state === "failed" && st.kind === "remove" ? st : null;
  const canAdd = !!data && st?.installed !== false && name.trim() !== "" && (data.mesh || login.trim() !== "") && !busy;
  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    flash(tr("Code copied"));
  };

  return (
    <>
      <SetTitle title={tr("Team")} sub={tr("Everyone who can sign in to this server. Each person has their own tasks, keys and connectors.")} />
      {error && <Notice tone="danger" inline className="mrow">{error}</Notice>}
      {data && st?.installed === false && (
        <Notice tone="warn" inline className="mrow">
          {tr("This server cannot add people from the app yet. An admin runs scripts/install-server.sh once, with TASKDESK_MULTIPLAYER=1.")}
        </Notice>
      )}
      {shown && (
        <SetGroup
          title={tr("{name} is on this server", { name: shown.name })}
        >
          {shown.code ? (
            <>
            <div className="mrow set-row muted">
              {tr("Send this invite link to {name} (valid once, for 30 minutes). They paste it into the Taskdesk desktop app on their computer. Keep it private: whoever uses it acts as {name}.", { name: shown.name })}
            </div>
            <div className="mrow join-code one-line">
              <code className="mono" title={shown.code}>{shown.code}</code>
              <Button size="sm" onClick={() => void copy(shown.code!)}>
                {tr("Copy")}
              </Button>
            </div>
            </>
          ) : (
            <div className="mrow set-row muted">{tr("They open this server with their Tailscale login and see their own Taskdesk.")}</div>
          )}
        </SetGroup>
      )}
      {failed && (
        <Notice tone="danger" inline className="mrow">
          <strong>{tr("{name} could not be added.", { name: failed.name ?? "" })}</strong>
          <pre className="set-log">{failed.message}</pre>
        </Notice>
      )}
      {lastRemove && (
        <Notice tone="danger" inline className="mrow">
          <strong>{tr("Removing {name} did not finish.", { name: lastRemove.name ?? "" })}</strong>
          <pre className="set-log">{lastRemove.message}</pre>
        </Notice>
      )}
      <SetGroup title={tr("People on this server")}>
        {data === null && <SkeletonRows rows={2} label={tr("Loading…")} className="set-skel" />}
        {data?.people.map((p) => {
          const admins = data.people.filter((x) => x.admin).length;
          const self = p.id === data.me;
          // The same rules as the server (addperson.ts checkRoleChange, checkRemove): never your own row, never the last admin.
          const items: Item[] = self
            ? []
            : [
                { label: p.admin ? tr("Make member") : tr("Make admin"), disabled: p.admin && admins <= 1, run: () => void setRole(p.id, !p.admin) },
                { label: tr("Remove from server…"), danger: true, disabled: p.admin && admins <= 1, movesFocus: true, run: () => setConfirming(p.id) },
              ];
          return (
            <Fragment key={p.id}>
              <SetRow label={<span className="row-person"><Avatar person={p.id} size={20} /> {p.name}</span>} tip={data.mesh ? undefined : p.login}>
                <span className="person-acts">
                  <Badge tone={p.admin ? "ok" : "neutral"} size="sm">{p.admin ? tr("Admin") : tr("Member")}</Badge>
                  {self ? <span className="person-acts-gap" aria-hidden /> : <RowMenu menu label={p.name} items={items} />}
                </span>
              </SetRow>
              {confirming === p.id && (
                <div ref={confirmRef} className="mrow set-row person-confirm" role="group" aria-label={tr("Remove {name} from this server", { name: p.name })} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setConfirming(null))}>
                  <span className="mrow-fill">{tr("{name} can no longer sign in; their tasks and files stay on the server.", { name: p.name })}</span>
                  <Button size="sm" variant="ghost" onClick={() => setConfirming(null)} disabled={acting}>
                    {tr("Cancel")}
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => void remove(p.id, p.name)} disabled={acting}>
                    {tr("Remove")}
                  </Button>
                </div>
              )}
            </Fragment>
          );
        })}
      </SetGroup>
      <SetGroup
        title={tr("Add a person")}
        note={data?.mesh ? tr("They connect with a one-time invite link. No account of theirs is needed.") : tr("They sign in with their own Tailscale login.")}
      >
        <SetRow label={tr("Name")}>
          <Input className="set-input" value={name} onChange={(e) => setName(e.target.value)} disabled={busy} spellCheck={false} maxLength={40} aria-label={tr("Name")} onKeyDown={(e) => e.key === "Enter" && canAdd && void add()} />
        </SetRow>
        {data && !data.mesh && (
          <SetRow label={tr("Tailscale login")}>
            <Input className="set-input" value={login} onChange={(e) => setLogin(e.target.value)} disabled={busy} spellCheck={false} placeholder="name@example.com" /* i18n-ignore */ aria-label={tr("Tailscale login")} onKeyDown={(e) => e.key === "Enter" && canAdd && void add()} />
          </SetRow>
        )}
        <SetSwitch label={tr("Admin")} tip={tr("May add people, manage accounts and see other people's tasks")} on={admin} onChange={setAdmin} disabled={busy} />
        <div className="mrow set-row">
          <span className="mrow-fill" />
          {busy && <span className="muted">{tr("Setting up {name}… this takes a minute, and Taskdesk restarts once.", { name: st?.name ?? tr("the person") })}</span>}
          <Button variant="primary" size="sm" disabled={!canAdd} onClick={() => void add()}>
            {tr("Add person")}
          </Button>
        </div>
      </SetGroup>
    </>
  );
}
