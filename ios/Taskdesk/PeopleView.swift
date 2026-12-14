import SwiftUI

/// Settings › Team, admins of a shared server only, as the web's (web/People.tsx): who is on this server, and adding a
/// person. The service cannot create Linux users, so Add leaves a request a root unit carries out (server/addperson.ts);
/// the page polls until it is done and then shows the new person's first invite link (Taskdesk network) to send them.
/// GET/POST /api/people-admin, admins only, never agents. Each other person's row has a ⋯ menu: Make admin / Make
/// member (POST /api/people-admin/:id) and Remove from server… (DELETE, confirmed inside the list).

struct PeopleAdmin: Decodable, Equatable {
    struct Person: Decodable, Equatable, Identifiable { var id: String; var name: String; var admin: Bool; var login: String }
    struct Status: Decodable, Equatable {
        var installed: Bool
        var rid: String?
        var state: String?
        var id: String?
        var name: String?
        var code: String?
        var message: String?
        /// What the last root run did: "add" (also when missing) or "remove".
        var kind: String?
    }
    var people: [Person]
    var mesh: Bool
    var status: Status
    /// The admin who looks: no role change or Remove on their own row.
    var me: String?
}
private struct PersonAdded: Decodable { var rid: String }
private struct PersonRemoved: Decodable { var note: String? }

extension API {
    func peopleAdmin() async throws -> PeopleAdmin { try JSONDecoder().decode(PeopleAdmin.self, from: await send("/api/people-admin", timeout: 20)) }
    /// The request id to wait for.
    func addPerson(name: String, login: String?, admin: Bool) async throws -> String {
        var b: [String: Any] = ["name": name, "admin": admin]
        if let login { b["login"] = login }
        return try JSONDecoder().decode(PersonAdded.self, from: await send("/api/people-admin", method: "POST", body: b, timeout: 30)).rid
    }
    /// A person's role (POST /api/people-admin/:id); never your own, never the last admin (the server refuses both).
    func setPersonAdmin(_ id: String, admin: Bool) async throws {
        _ = try await send("/api/people-admin/\(id)", method: "POST", body: ["admin": admin], timeout: 20)
    }
    /// Remove from server (DELETE /api/people-admin/:id): a note when part of it is left to an admin on the server.
    func removePerson(_ id: String) async throws -> String? {
        try JSONDecoder().decode(PersonRemoved.self, from: await send("/api/people-admin/\(id)", method: "DELETE", timeout: 30)).note
    }
}

struct PeopleView: View {
    @EnvironmentObject var store: Store
    @State private var data: PeopleAdmin?
    @State private var error: String?
    @State private var name = ""
    @State private var login = ""
    @State private var admin = false
    @State private var busy = false
    @State private var waiting: String?
    @State private var shown: (name: String, code: String?)?
    @State private var confirming: String?
    @State private var acting = false
    private let timer = Timer.publish(every: 2.5, on: .main, in: .common).autoconnect()
    private typealias P = SettingsTree.People

    var body: some View {
        Form {
            Section {
                EmptyView()
            } footer: {
                Text(tr("Everyone who can sign in to this server. Each person has their own tasks, keys and connectors."))
            }
            if let error { Section { Text(error).foregroundStyle(.red) } }
            if let data, !data.status.installed {
                Section { Text(tr("This server cannot add people from the app yet. An admin runs scripts/install-server.sh once, with TASKDESK_MULTIPLAYER=1.")).foregroundStyle(.orange) }
            }
            if let shown {
                Section(tr("{name} is on this server", ["name": shown.name])) {
                    if let code = shown.code {
                        Text(tr("Send this invite link to {name} (valid once, for 30 minutes). They paste it into the Taskdesk desktop app on their computer. Keep it private: whoever uses it acts as {name}.", ["name": shown.name]))
                            .font(.subheadline).foregroundStyle(.secondary)
                        Text(code).font(.caption.monospaced()).textSelection(.enabled).lineLimit(3)
                        HStack {
                            Button(tr("Copy")) {
                                UIPasteboard.general.string = code
                                store.show(tr("Code copied"), undo: nil, reopen: nil)
                            }
                            Spacer()
                            ShareLink(item: code) { Image(systemName: "square.and.arrow.up") }.accessibilityLabel(tr("Share"))
                        }
                    } else {
                        Text(tr("They open this server with their Tailscale login and see their own Taskdesk.")).foregroundStyle(.secondary)
                    }
                }
            }
            if let data, data.status.state == "failed", !busy, data.status.kind != "remove" {
                Section {
                    Text(tr("{name} could not be added.", ["name": data.status.name ?? ""])).font(.subheadline.weight(.semibold)).foregroundStyle(.red)
                    if let m = data.status.message { Text(m).font(.caption.monospaced()).foregroundStyle(.secondary) }
                }
            }
            if let data, data.status.state == "failed", data.status.kind == "remove" {
                Section {
                    Text(tr("Removing {name} did not finish.", ["name": data.status.name ?? ""])).font(.subheadline.weight(.semibold)).foregroundStyle(.red)
                    if let m = data.status.message { Text(m).font(.caption.monospaced()).foregroundStyle(.secondary) }
                }
            }
            Section(tr(P.onServer)) {
                if let data {
                    let admins = data.people.filter(\.admin).count
                    ForEach(data.people) { p in
                        personRow(p, mesh: data.mesh, isSelf: p.id == data.me, lastAdmin: p.admin && admins <= 1)
                        if confirming == p.id {
                            // Remove asks once more inside the list, no dialog: one sentence, Cancel, a red Remove.
                            VStack(alignment: .leading, spacing: 8) {
                                Text(tr("{name} can no longer sign in; their tasks and files stay on the server.", ["name": p.name])).font(.subheadline)
                                HStack {
                                    Spacer()
                                    Button(tr("Cancel")) { confirming = nil }.buttonStyle(.borderless).disabled(acting)
                                    Button(tr("Remove"), role: .destructive) { Task { await remove(p) } }.buttonStyle(.borderless).disabled(acting)
                                }
                            }
                        }
                    }
                } else if error == nil {
                    ProgressView()
                }
            }
            Section {
                TextField(tr(P.name), text: Binding(get: { name }, set: { name = String($0.prefix(40)) }))
                    .autocorrectionDisabled().disabled(busy)
                if let data, !data.mesh {
                    TextField(tr(P.login), text: $login).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled().disabled(busy)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Toggle(tr(P.admin), isOn: $admin).tint(Palette.live).disabled(busy)
                    Text(tr("May add people, manage accounts and see other people's tasks")).font(.caption).foregroundStyle(.secondary)
                }
                if busy {
                    Text(tr("Setting up {name}… this takes a minute, and Taskdesk restarts once.", ["name": data?.status.name ?? tr("the person")])).font(.caption).foregroundStyle(.secondary)
                }
                Button(tr("Add person")) { Task { await add() } }.disabled(!canAdd)
            } header: { Text(tr(P.add)) } footer: {
                Text(data?.mesh == true ? tr("They connect with a one-time invite link. No account of theirs is needed.") : tr("They sign in with their own Tailscale login."))
            }
        }
        .navigationTitle(tr(SettingsTree.entry("people").key))
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .refreshable { await load() }
        .onReceive(timer) { _ in if busy { Task { await load() } } }
    }

    /// One person: name (and login on a Tailscale server), the role, and for the others a ⋯ menu with Make admin /
    /// Make member and Remove from server…. Never your own row, never the last admin (the server refuses both too).
    @ViewBuilder private func personRow(_ p: PeopleAdmin.Person, mesh: Bool, isSelf: Bool, lastAdmin: Bool) -> some View {
        HStack {
            Text(mesh ? p.name : "\(p.name) · \(p.login)").lineLimit(1)
            Spacer()
            Text(p.admin ? tr("Admin") : tr("Member")).foregroundStyle(.secondary)
            if !isSelf {
                Menu {
                    Button(p.admin ? tr("Make member") : tr("Make admin")) { Task { await setRole(p, admin: !p.admin) } }.disabled(lastAdmin)
                    Button(tr("Remove from server…"), role: .destructive) { confirming = p.id }.disabled(lastAdmin)
                } label: {
                    Image(systemName: "ellipsis.circle").accessibilityLabel(tr("More for {label}", ["label": p.name]))
                }
                .disabled(acting)
            }
        }
    }

    private func setRole(_ p: PeopleAdmin.Person, admin: Bool) async {
        guard let api = store.api else { return }
        error = nil
        acting = true
        defer { acting = false }
        do {
            try await api.setPersonAdmin(p.id, admin: admin)
            store.show(admin ? tr("{name} is an admin now", ["name": p.name]) : tr("{name} is a member now", ["name": p.name]), undo: nil, reopen: nil)
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func remove(_ p: PeopleAdmin.Person) async {
        guard let api = store.api else { return }
        error = nil
        acting = true
        defer { acting = false }
        do {
            let note = try await api.removePerson(p.id)
            confirming = nil
            if let note { self.error = note }
            store.show(tr("{name} removed", ["name": p.name]), undo: nil, reopen: nil)
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private var canAdd: Bool {
        guard let data else { return false }
        return data.status.installed && !name.trimmingCharacters(in: .whitespaces).isEmpty && (data.mesh || !login.trimmingCharacters(in: .whitespaces).isEmpty) && !busy
    }

    private func load() async {
        guard let api = store.api else { return }
        do {
            let r = try await api.peopleAdmin()
            data = r
            error = nil
            let st = r.status
            if let w = waiting, st.rid == w, st.state == "done" {
                waiting = nil
                busy = false
                shown = (st.name ?? "", st.code)
                store.show(tr("{name} added", ["name": st.name ?? ""]), undo: nil, reopen: nil)
            } else if let w = waiting, st.rid == w, st.state == "failed" {
                waiting = nil
                busy = false
            }
        } catch {
            // The service restarts once while the new person is set up: keep waiting, the next try gets through.
            if waiting == nil { self.error = error.localizedDescription }
        }
    }

    private func add() async {
        guard let api = store.api, let data else { return }
        error = nil
        shown = nil
        busy = true
        do {
            waiting = try await api.addPerson(name: name.trimmingCharacters(in: .whitespaces), login: data.mesh ? nil : login.trimmingCharacters(in: .whitespaces), admin: admin)
            name = ""
            login = ""
            admin = false
        } catch {
            self.error = error.localizedDescription
            busy = false
        }
    }
}
