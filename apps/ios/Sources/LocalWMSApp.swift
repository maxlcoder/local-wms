import SwiftUI

private struct Session: Decodable { let token: String; let name: String }
private struct Captcha: Decodable { let id: String; let image: String }
private struct Failure: Decodable { let error: String }
private struct Inventory: Decodable {
    var warehouses: [Warehouse] = []
    var products: [Product] = []
    var grants: [String: WarehouseGrant]?
}
private struct WarehouseGrant: Decodable {
    let warehouseId: String
    let role: String
    let canExport: Bool
    let canRecover: Bool
}
private struct SpaceMember: Decodable, Identifiable {
    let id: String
    let name: String
    let grants: [WarehouseGrant]
}
private struct SentInvitation: Decodable, Identifiable {
    let id: String
    let name: String
    let status: String
}
private struct Space: Decodable, Identifiable {
    let id: String
    let name: String
    let owned: Bool
}
private struct Invitation: Decodable, Identifiable {
    let id: String
    let spaceId: String
    let name: String
}
private struct ExportFile: Identifiable {
    let url: URL
    var id: URL { url }
}
private struct Warehouse: Decodable, Identifiable {
    let id: String
    let name: String
    let type: String
    let skus: [String: Product]?
    let stock: [String: Int]
    let damaged: [String: Int]?
    let events: [Movement]
}
private struct Product: Decodable, Identifiable {
    let id: String
    let code: String
    let name: String
    let spec: String
    let category: String
    let unit: String
    let barcode: String
    let threshold: Int
    let productId: String?
    let archived: Bool?
}
private func damagedTotal(_ warehouses: [Warehouse], product: Product) -> String {
    var counts: [String: Int] = [:]
    for warehouse in warehouses {
        for sku in (warehouse.skus ?? [:]).values {
            guard (sku.productId ?? sku.id) == (product.productId ?? product.id) else { continue }
            counts[sku.unit, default: 0] += warehouse.damaged?[sku.id] ?? 0
        }
    }
    return counts.isEmpty ? "0" : counts.keys.sorted().map { "\(counts[$0, default: 0]) \($0)" }.joined(separator: "、")
}

private struct Movement: Decodable, Identifiable {
    let id: String
    let sku: String
    let kind: String
    let qty: Int
    let damagedBefore: Int?
    let damagedAfter: Int?
    let before: Int
    let after: Int
    let returned: Int
}
private struct APIError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

@MainActor private final class InventoryStore: ObservableObject {
    @Published var session: Session?
    @Published var captcha: Captcha?
    @Published var inventory = Inventory()
    @Published var spaces: [Space] = []
    @Published var invitations: [Invitation] = []
    @Published var members: [SpaceMember] = []
    @Published var sentInvitations: [SentInvitation] = []
    @Published var currentSpace = ""
    @Published var exportFile: ExportFile?
    @Published var error: String?
    @Published var busy = false
    var server = "http://localhost:8080"

    var ownsSpace: Bool { spaces.first { $0.id == currentSpace }?.owned == true }

    func allows(_ kind: String, warehouse: String) -> Bool {
        if ownsSpace { return true }
        guard let grant = inventory.grants?[warehouse] else { return false }
        switch kind {
        case "receipt", "sale", "return": return grant.role == "operator"
        case "count": return grant.role == "counter"
        case "recovery": return grant.canRecover
        case "export": return grant.canExport
        default: return false
        }
    }

    private func scoped(_ path: String) -> String {
        "spaces/" + currentSpace + "/" + path
    }

    private func request<T: Decodable>(_ path: String, body: [String: Any]? = nil, method: String? = nil, key: String? = nil) async throws -> T {
        let data = try await requestData(path, body: body, method: method, key: key)
        return try JSONDecoder().decode(T.self, from: data)
    }

    private func requestData(_ path: String, body: [String: Any]? = nil, method: String? = nil, key: String? = nil) async throws -> Data {
        guard let url = URL(string: server.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + "/api/" + path),
              ["http", "https"].contains(url.scheme ?? ""), url.host != nil else {
            throw APIError(message: "请输入有效的服务地址")
        }
        var request = URLRequest(url: url)
        request.timeoutInterval = 20
        if let session { request.setValue("Bearer " + session.token, forHTTPHeaderField: "Authorization") }
        if let body {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body, options: .sortedKeys)
        }
        if let method { request.httpMethod = method }
        if let key { request.setValue(key, forHTTPHeaderField: "Idempotency-Key") }
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw APIError(message: (try? JSONDecoder().decode(Failure.self, from: data).error) ?? "服务请求失败")
        }
        return data
    }

    private func perform(_ operation: () async throws -> Void) async -> Bool {
        guard !busy else { return false }
        busy = true
        defer { busy = false }
        do { try await operation(); return true }
        catch { self.error = error.localizedDescription; return false }
    }

    func refreshCaptcha() async {
        captcha = nil
        _ = await perform { captcha = try await request("captchas", body: [:]) }
    }

    func authenticate(name: String, password: String, register: Bool, answer: String) async {
        guard let challenge = captcha else { return }
        captcha = nil
        await perform {
            session = try await request(register ? "accounts" : "sessions", body: ["name": name, "password": password, "captchaId": challenge.id, "captchaAnswer": answer])
            do {
                spaces = try await request("spaces")
                invitations = try await request("invitations")
                currentSpace = spaces.first(where: { $0.owned })?.id ?? ""
                inventory = try await request(scoped("inventory"))
            }
            catch { session = nil; throw error }
        }
        if session == nil { await refreshCaptcha() }
    }

    func refresh() async {
        await perform {
            inventory = Inventory()
            spaces = try await request("spaces")
            invitations = try await request("invitations")
            if !spaces.contains(where: { $0.id == currentSpace }) {
                currentSpace = spaces.first(where: { $0.owned })?.id ?? ""
            }
            inventory = try await request(scoped("inventory"))
        }
    }

    func switchSpace(_ id: String) async {
        await perform {
            currentSpace = id
            inventory = Inventory()
            inventory = try await request(scoped("inventory"))
        }
    }

    func accept(_ invitation: Invitation) async {
        await perform {
            _ = try await requestData("spaces/" + invitation.spaceId + "/invitations/" + invitation.id + "/acceptance", method: "PUT")
            spaces = try await request("spaces")
            invitations = try await request("invitations")
        }
    }

    private func loadMembers() async throws {
        members = try await request(scoped("members"))
        let records: [SentInvitation] = try await request(scoped("invitations"))
        sentInvitations = records.filter { $0.status == "pending" }
    }

    func refreshMembers() async {
        guard ownsSpace else { return }
        _ = await perform { try await loadMembers() }
    }

    func changeMembership(_ path: String, method: String, body: [String: Any]? = nil) async -> Bool {
        guard ownsSpace else { return false }
        return await perform {
            _ = try await requestData(scoped(path), body: body, method: method)
            try await loadMembers()
        }
    }

    func export(_ warehouse: String) async {
        await perform {
            let data = try await requestData(scoped("warehouses/" + warehouse + "/exports"))
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("warehouse-" + UUID().uuidString + ".json")
            try data.write(to: url, options: .atomic)
            exportFile = ExportFile(url: url)
        }
    }

    func command(_ body: [String: Any]) async -> Bool {
        await perform {
            var fields = body
            let key = fields.removeValue(forKey: "id") as? String
            let kind = fields.removeValue(forKey: "kind") as? String ?? ""
            let warehouse = fields.removeValue(forKey: "warehouse") as? String ?? ""
            let base = "warehouses/" + warehouse + "/"
            switch kind {
            case "warehouse":
                inventory = try await request(scoped("warehouses"), body: fields, key: key)
            case "attach":
                guard let sku = fields["sku"] as? String, !sku.isEmpty else { throw APIError(message: "请选择规格") }
                inventory = try await request(scoped(base + "skus/" + sku), method: "PUT", key: key)
            case "product":
                guard var product = fields["product"] as? [String: Any], let code = product["code"] as? String else {
                    throw APIError(message: "缺少商品资料")
                }
                product["warehouse"] = warehouse
                if let existing = inventory.products.first(where: { $0.code == code && $0.archived != true }),
                   let productId = existing.productId {
                    inventory = try await request(scoped("products/" + productId + "/skus"), body: product, key: key)
                } else {
                    product["skus"] = [product]
                    inventory = try await request(scoped("products"), body: product, key: key)
                }
            default:
                let paths = ["receipt":"receipts", "sale":"sales", "return":"returns", "count":"counts", "recovery":"recoveries"]
                guard let path = paths[kind] else { throw APIError(message: "未知库存操作") }
                inventory = try await request(scoped(base + path), body: fields, key: key)
            }
        }
    }

    func refreshInvitations() async {
        _ = await perform { invitations = try await request("invitations") }
    }

    func changePassword(current: String, new: String) async -> Bool {
        await perform {
            _ = try await requestData("accounts/current/password",
                body: ["currentPassword": current, "newPassword": new], method: "PUT")
            clearSession()
            error = "密码已修改，请重新登录"
        }
    }

    private func clearSession() {
        session = nil
        inventory = Inventory()
        spaces = []
        invitations = []
        members = []
        sentInvitations = []
        currentSpace = ""
    }

    func signOut() async {
        await perform {
            guard let session, let url = URL(string: server.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + "/api/sessions/current") else { return }
            var request = URLRequest(url: url)
            request.httpMethod = "DELETE"
            request.setValue("Bearer " + session.token, forHTTPHeaderField: "Authorization")
            let (_, response) = try await URLSession.shared.data(for: request)
            guard let status = (response as? HTTPURLResponse)?.statusCode, status == 204 || status == 401 else {
                throw APIError(message: "无法注销当前会话")
            }
            clearSession()
        }
    }
}

private struct Action: Identifiable {
    let id = UUID()
    let kind: String
    var warehouse: String = ""
    var product: String = ""
    var sale: String = ""
    var expected: Int = 0
    var expectedDamaged: Int = 0
    var limit: Int = 100_000_000
    var title: String {
        ["warehouse":"创建仓库", "product":"新建规格", "attach":"从商品库添加",
         "receipt":"入库", "sale":"销售", "count":"盘点", "recovery":"转为可售", "return":"退货"][kind] ?? kind
    }
}

@main struct LocalWMSApp: App {
    var body: some Scene { WindowGroup { Home() } }
}

private enum AccountSheet: String, Identifiable {
    case inbox, profile, password
    var id: String { rawValue }
}

private struct Home: View {
    @StateObject private var store = InventoryStore()
    @State private var server = "http://localhost:8080"
    @State private var name = ""
    @State private var password = ""
    @State private var captchaAnswer = ""
    @State private var selected = ""
    @State private var query = ""
    @State private var action: Action?
    @State private var accountSheet: AccountSheet?
    @State private var confirmSignOut = false

    private var warehouse: Warehouse? {
        store.inventory.warehouses.first { $0.id == selected } ?? store.inventory.warehouses.first
    }

    var body: some View {
        NavigationStack {
            Group {
                if store.session == nil { login }
                else { stock }
            }
            .navigationTitle("衣仓")
            .toolbar {
                if let session = store.session {
                    ToolbarItemGroup(placement: .navigationBarTrailing) {
                        Button { accountSheet = .inbox } label: {
                            Image(systemName: store.invitations.isEmpty ? "envelope" : "envelope.badge")
                        }.accessibilityLabel("站内消息，\(store.invitations.count)条待处理")
                        Menu {
                            Button { accountSheet = .profile } label: { Label("个人信息", systemImage: "person.crop.circle") }
                            Button { accountSheet = .password } label: { Label("修改密码", systemImage: "key") }
                            Button(role: .destructive) { confirmSignOut = true } label: {
                                Label("退出登录", systemImage: "rectangle.portrait.and.arrow.right")
                            }
                        } label: {
                            Text(String(session.name.prefix(1)).uppercased())
                                .font(.caption.bold()).padding(8)
                                .background(Circle().fill(Color.accentColor.opacity(0.16)))
                        }.accessibilityLabel("账户菜单")
                    }
                }
            }
            .confirmationDialog("退出登录？", isPresented: $confirmSignOut) {
                Button("退出登录", role: .destructive) { Task { await store.signOut() } }
            }
            .sheet(item: $accountSheet) { sheet in
                AccountPanel(sheet: sheet, store: store)
            }
            .sheet(item: $action) { action in ActionForm(action: action, store: store) }
            .sheet(item: $store.exportFile) { file in
                VStack {
                    ShareLink(item: file.url) { Label("分享仓库导出文件", systemImage: "square.and.arrow.up") }
                    Button("关闭") { store.exportFile = nil }
                }.padding().onDisappear { try? FileManager.default.removeItem(at: file.url) }
            }
            .alert("操作提示", isPresented: Binding(get: { store.error != nil }, set: { if !$0 { store.error = nil } })) {
                Button("确定", role: .cancel) { store.error = nil }
            } message: { Text(store.error ?? "") }
        }
    }

    private var login: some View {
        Form {
            Section("服务地址") {
                TextField("http://localhost:8080", text: $server)
                    .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
            }
            Section("账户") {
                TextField("账户名称", text: $name).textInputAutocapitalization(.never)
                SecureField("密码（至少 8 个字符）", text: $password)
                if let challenge = store.captcha,
                   let encoded = challenge.image.split(separator: ",", maxSplits: 1).last,
                   let data = Data(base64Encoded: String(encoded)), let picture = UIImage(data: data) {
                    Image(uiImage: picture).accessibilityLabel("六位数字图形验证码")
                }
                Button("换一张") { refreshCaptcha() }.disabled(store.busy)
                TextField("输入图中的六位数字", text: $captchaAnswer).keyboardType(.numberPad)
                Button("登录") { authenticate(register: false) }.disabled(!canAuthenticate)
                Button("注册") { authenticate(register: true) }.disabled(!canAuthenticate || password.count < 8)
            }
        }
        .task { await store.refreshCaptcha() }
        .onChange(of: server) { _ in store.captcha = nil; captchaAnswer = "" }
    }

    private var canAuthenticate: Bool {
        !store.busy && !name.isEmpty && !password.isEmpty && captchaAnswer.count == 6 && store.captcha != nil
    }

    private func refreshCaptcha() {
        store.server = server
        captchaAnswer = ""
        Task { await store.refreshCaptcha() }
    }

    private func authenticate(register: Bool) {
        store.server = server
        let answer = captchaAnswer
        captchaAnswer = ""
        Task { await store.authenticate(name: name, password: password, register: register, answer: answer) }
    }

    private var stock: some View {
        List {
            Section("空间") {
                Picker("当前空间", selection: Binding(get: { store.currentSpace }, set: { id in
                    selected = ""
                    query = ""
                    Task { await store.switchSpace(id) }
                })) {
                    ForEach(store.spaces) { space in
                        Text(space.owned ? "我的空间" : space.name + "的空间").tag(space.id)
                    }
                }.disabled(store.busy)
            }
            if store.ownsSpace {
                NavigationLink("商品库") { ProductLibrary(store: store, action: $action) }
                NavigationLink("成员与授权") { MemberManagement(store: store) }
            }
            Section("仓库") {
                if let warehouse {
                    Picker("当前仓库", selection: Binding(get: { warehouse.id }, set: { selected = $0 })) {
                        ForEach(store.inventory.warehouses) { item in Text(item.name + " · " + item.type).tag(item.id) }
                    }
                }
                if store.ownsSpace { Button("创建仓库") { action = Action(kind: "warehouse") } }
                if let warehouse, store.allows("export", warehouse: warehouse.id) {
                    Button("导出仓库") { Task { await store.export(warehouse.id) } }.disabled(store.busy)
                }
                if warehouse == nil && !store.ownsSpace { Text("暂无已授权的仓库") }
            }
            if let warehouse {
                Section("商品库存") {
                    if store.ownsSpace { Button("从商品库添加") { action = Action(kind: "attach", warehouse: warehouse.id) } }
                    ForEach((warehouse.skus.map { Array($0.values) } ?? store.inventory.products).sorted { $0.id < $1.id }.filter { product in
                        warehouse.stock[product.id] != nil && (query.isEmpty ||
                            [product.name, product.code, product.spec, product.barcode].contains { $0.localizedCaseInsensitiveContains(query) })
                    }) { product in
                        productRow(product, warehouse: warehouse)
                    }
                }
                Section("库存流水") {
                    ForEach(Array(warehouse.events.reversed())) { event in
                        let labels = ["receipt":"入库", "sale":"销售", "count":"盘点", "return":"退货", "damaged_return":"残次退货", "recovery":"转为可售"]
                        let product = warehouse.skus?[event.sku] ?? store.inventory.products.first { $0.id == event.sku }
                        VStack(alignment: .leading) {
                            Text((labels[event.kind] ?? event.kind) + " · " + (product?.name ?? ""))
                            Text("\(event.before) → \(event.after)，数量 \(event.qty)").foregroundStyle(.secondary)
                            if let before = event.damagedBefore, let after = event.damagedAfter {
                                Text("残次 \(before) → \(after)").foregroundStyle(.secondary)
                            }
                            if event.kind == "sale" && event.qty > event.returned && store.allows("return", warehouse: warehouse.id) {
                                Button("退货") {
                                    action = Action(kind: "return", warehouse: warehouse.id, product: event.sku,
                                                    sale: event.id, limit: event.qty - event.returned)
                                }
                            }
                        }.buttonStyle(.borderless)
                    }
                }
            }
        }.searchable(text: $query, prompt: "商品、款号、规格或条码")
         .refreshable { await store.refresh() }
    }

    private func productRow(_ product: Product, warehouse: Warehouse) -> some View {
        let quantity = warehouse.stock[product.id] ?? 0
        return VStack(alignment: .leading, spacing: 6) {
            Text(product.name + (product.archived == true ? " · 已移除" : "")).font(.headline)
            Text(product.code + " · " + product.spec).foregroundStyle(.secondary)
            Text("\(quantity) \(product.unit)").foregroundStyle(quantity <= product.threshold ? Color.red : Color.primary)
            Text("规格残次 \(warehouse.damaged?[product.id] ?? 0) \(product.unit) · 本仓整款残次 \(damagedTotal([warehouse], product: product))")
            HStack {
                let damagedCount = warehouse.damaged?[product.id] ?? 0
                let operations = product.archived == true ? ["sale", "count"] : ["receipt", "sale", "count"]
                ForEach((operations + (damagedCount > 0 ? ["recovery"] : [])).filter { store.allows($0, warehouse: warehouse.id) }, id: \.self) { kind in
                    let operation = Action(kind: kind, warehouse: warehouse.id, product: product.id, expected: quantity, expectedDamaged: damagedCount, limit: kind == "recovery" ? damagedCount : 100_000_000)
                    Button(operation.title) { action = operation }
                }
            }.buttonStyle(.borderless)
        }
    }
}

private struct AccountPanel: View {
    let sheet: AccountSheet
    @ObservedObject var store: InventoryStore
    @Environment(\.dismiss) private var dismiss
    @State private var current = ""
    @State private var new = ""
    @State private var confirmation = ""

    private var title: String {
        switch sheet {
        case .inbox: return "站内消息"
        case .profile: return "个人信息"
        case .password: return "修改密码"
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                switch sheet {
                case .inbox:
                    if store.invitations.isEmpty { Text("暂无待处理的消息") }
                    ForEach(store.invitations) { invitation in
                        Section("空间授权邀请") {
                            Text(invitation.name + " 邀请你加入其空间。")
                            Button("接受邀请") { Task { await store.accept(invitation) } }
                        }
                    }
                case .profile:
                    LabeledContent("账户名称", value: store.session?.name ?? "")
                case .password:
                    Section {
                        SecureField("当前密码", text: $current).textContentType(.password)
                        SecureField("新密码", text: $new).textContentType(.newPassword)
                        SecureField("确认新密码", text: $confirmation).textContentType(.newPassword)
                        if !confirmation.isEmpty && new != confirmation {
                            Text("两次输入的新密码不一致").foregroundStyle(.red)
                        }
                        Button("保存密码") {
                            Task { if await store.changePassword(current: current, new: new) { dismiss() } }
                        }.disabled(current.isEmpty || new.utf8.count < 8 || new.utf8.count > 72 || new != confirmation)
                    } footer: {
                        Text("改密后，所有设备都需要重新登录。")
                    }
                }
            }
            .disabled(store.busy)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("关闭") { dismiss() } } }
            .task { if sheet == .inbox { await store.refreshInvitations() } }
            .refreshable { if sheet == .inbox { await store.refreshInvitations() } }
            .alert("操作提示", isPresented: Binding(
                get: { store.session != nil && store.error != nil },
                set: { if !$0 { store.error = nil } }
            )) { Button("确定", role: .cancel) { store.error = nil } } message: {
                Text(store.error ?? "")
            }
        }
    }
}

private struct MemberManagement: View {
    @ObservedObject var store: InventoryStore
    @State private var target = ""
    @State private var name = ""
    @State private var warehouseId = ""
    @State private var role = "viewer"
    @State private var canExport = false
    @State private var canRecover = false
    @State private var confirmingRemoval = false

    private var member: SpaceMember? { store.members.first { $0.id == target } }
    private var grant: WarehouseGrant? { member?.grants.first { $0.warehouseId == warehouseId } }
    private var grantPath: String { "warehouses/" + warehouseId + "/grants/" + target }
    private var grantBody: [String: Any] {
        ["warehouseId": warehouseId, "role": role, "canExport": canExport, "canRecover": canRecover]
    }

    var body: some View {
        Form {
            Section("成员") {
                Picker("操作对象", selection: $target) {
                    Text("邀请用户").tag("")
                    ForEach(store.members) { Text($0.name).tag($0.id) }
                }
                if member == nil {
                    TextField("已注册的账户名称", text: $name)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                }
            }
            Section("仓库授权") {
                Picker("仓库", selection: $warehouseId) {
                    Text(member == nil ? "暂不授权" : "选择仓库").tag("")
                    ForEach(store.inventory.warehouses) { Text($0.name).tag($0.id) }
                }
                if !warehouseId.isEmpty {
                    Picker("角色", selection: $role) {
                        Text("只读").tag("viewer")
                        Text("出入库员").tag("operator")
                        Text("盘点员").tag("counter")
                    }
                    Toggle("导出", isOn: $canExport)
                    Toggle("残次转可售", isOn: $canRecover)
                }
                if member == nil {
                    Button("发送邀请") {
                        let body: [String: Any] = ["name": name, "grants": warehouseId.isEmpty ? [] : [grantBody]]
                        Task {
                            if await store.changeMembership("invitations", method: "POST", body: body) {
                                name = ""
                                warehouseId = ""
                            }
                        }
                    }.disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                } else {
                    Button("保存授权") {
                        Task { _ = await store.changeMembership(grantPath, method: "PUT", body: grantBody) }
                    }.disabled(warehouseId.isEmpty)
                    Button("撤销仓库授权", role: .destructive) {
                        Task {
                            if await store.changeMembership(grantPath, method: "DELETE") { loadGrant() }
                        }
                    }.disabled(grant == nil)
                    Button("移除成员", role: .destructive) { confirmingRemoval = true }
                }
            }
            if !store.sentInvitations.isEmpty {
                Section("待接受邀请") {
                    ForEach(store.sentInvitations) { Text($0.name) }
                }
            }
        }
        .navigationTitle("成员与授权")
        .disabled(store.busy || !store.ownsSpace)
        .task { await store.refreshMembers() }
        .refreshable { await store.refreshMembers() }
        .onChange(of: target) { _ in warehouseId = ""; loadGrant() }
        .onChange(of: warehouseId) { _ in loadGrant() }
        .confirmationDialog("移除该成员并撤销全部仓库授权？", isPresented: $confirmingRemoval, titleVisibility: .visible) {
            Button("移除成员", role: .destructive) {
                Task {
                    if await store.changeMembership("members/" + target, method: "DELETE") { target = "" }
                }
            }
        }
    }

    private func loadGrant() {
        role = grant?.role ?? "viewer"
        canExport = grant?.canExport ?? false
        canRecover = grant?.canRecover ?? false
    }
}

private struct ProductLibrary: View {
    @ObservedObject var store: InventoryStore
    @Binding var action: Action?
    @State private var search = ""
    @State private var target = ""

    private var groups: [[Product]] {
        let active = store.inventory.products.filter { $0.archived != true }
        let byProduct = Dictionary(grouping: active) { $0.productId ?? $0.code }
        return byProduct.values.filter { rows in
            search.isEmpty || rows.contains { product in
                [product.code, product.name, product.spec, product.barcode, product.category]
                    .contains { $0.localizedCaseInsensitiveContains(search) }
            }
        }.sorted { ($0.first?.code ?? "") < ($1.first?.code ?? "") }
    }

    var body: some View {
        let warehouses = store.inventory.warehouses
        let destination = warehouses.first { $0.id == target } ?? warehouses.first
        List {
            Button("新建商品规格") { action = Action(kind: "product") }
            if let destination {
                Picker("加入到", selection: Binding(get: { destination.id }, set: { target = $0 })) {
                    ForEach(warehouses) { Text($0.name).tag($0.id) }
                }
            } else {
                Button("创建仓库") { action = Action(kind: "warehouse") }
            }
            if groups.isEmpty { Text("暂无匹配商品").foregroundStyle(.secondary) }
            ForEach(groups, id: \.first?.id) { rows in
                if let first = rows.first {
                    Section(first.name + " · " + first.code + " · " + first.category) {
                        Text("各仓整款残次 " + damagedTotal(warehouses, product: first))
                        ForEach(rows) { sku in
                            VStack(alignment: .leading, spacing: 6) {
                                Text(sku.spec).font(.headline)
                                ForEach(warehouses) { warehouse in
                                    if let count = warehouse.stock[sku.id] {
                                        Text("\(warehouse.name) · 可售 \(count) · 残次 \(warehouse.damaged?[sku.id] ?? 0) \(sku.unit)")
                                    }
                                }
                                if let destination, destination.stock[sku.id] == nil {
                                    Button("加入" + destination.name) {
                                        Task {
                                            _ = await store.command(["id": UUID().uuidString, "kind": "attach",
                                                "warehouse": destination.id, "sku": sku.id])
                                        }
                                    }.disabled(store.busy)
                                }
                            }
                        }
                    }
                }
            }
        }
        .navigationTitle("商品库")
        .searchable(text: $search, prompt: "品名、款号、规格、品类或条码")
        .refreshable { await store.refresh() }
    }
}

private struct ActionForm: View {
    let action: Action
    @ObservedObject var store: InventoryStore
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var code = ""
    @State private var spec = ""
    @State private var barcode = ""
    @State private var category = "服装"
    @State private var unit = "件"
    @State private var type = "门店仓"
    @State private var sku = ""
    @State private var quantity = ""
    @State private var damagedQuantity = ""
    @State private var note = ""
    @State private var damaged = false

    var body: some View {
        NavigationStack {
            Form {
                switch action.kind {
                case "warehouse":
                    TextField("仓库名称", text: $name)
                    picker("仓库类型", selection: $type, values: ["门店仓","后备仓","中心仓","其他"])
                case "product":
                    TextField("款号", text: $code)
                    TextField("商品名称", text: $name)
                    picker("品类", selection: $category, values: ["服装","帽子","首饰","其他"])
                    TextField("规格（可选）", text: $spec)
                    TextField("条码（可选）", text: $barcode)
                    picker("单位", selection: $unit, values: ["件","顶","对","条","套"])
                case "attach":
                    Picker("商品规格", selection: $sku) {
                        Text("请选择").tag("")
                        ForEach(store.inventory.products.filter { product in
                            product.archived != true && store.inventory.warehouses.first { $0.id == action.warehouse }?.stock[product.id] == nil
                        }) { product in Text(product.name + " · " + product.spec).tag(product.id) }
                    }
                default:
                    TextField(action.kind == "count" ? "实盘可售数量" : action.kind == "receipt" ? "可售入库数量" : "数量", text: $quantity).keyboardType(.numberPad)
                    TextField(action.kind == "recovery" ? "复检或处理说明" : "备注", text: $note)
                    if action.kind == "receipt" || action.kind == "count" {
                        TextField(action.kind == "count" ? "实盘残次数量" : "残次入库数量", text: $damagedQuantity)
                            .keyboardType(.numberPad)
                            .onAppear { damagedQuantity = String(action.kind == "count" ? action.expectedDamaged : 0) }
                    }
                    if action.kind == "return" { Toggle("残次品", isOn: $damaged) }
                }
                if let error = store.error { Text(error).foregroundStyle(.red) }
            }
            .navigationTitle(action.title)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() }.disabled(store.busy) }
                ToolbarItem(placement: .confirmationAction) { Button("确认") { Task { await submit() } }.disabled(store.busy) }
            }
        }
    }

    private func picker(_ label: String, selection: Binding<String>, values: [String]) -> some View {
        Picker(label, selection: selection) { ForEach(values, id: \.self) { Text($0).tag($0) } }
    }

    private func submit() async {
        var body: [String: Any] = ["id": action.id.uuidString, "kind": action.kind, "warehouse": action.warehouse]
        switch action.kind {
        case "warehouse":
            body["name"] = name
            body["type"] = type
        case "product":
            body["product"] = ["name": name, "code": code, "spec": spec, "barcode": barcode,
                               "category": category, "unit": unit, "threshold": 2]
        case "attach": body["sku"] = sku
        default:
            guard let number = Int(quantity), number >= ((action.kind == "count" || action.kind == "receipt") ? 0 : 1), number <= action.limit else {
                store.error = "请输入有效数量"
                return
            }
            body["qty"] = number
            body["sku"] = action.product
            body["sale"] = action.sale
            body["note"] = note
            if action.kind == "recovery" && note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                store.error = "请填写复检或处理说明"
                return
            }
            body["expected"] = action.expected
            if action.kind == "receipt" || action.kind == "count" {
                guard let damagedCount = Int(damagedQuantity), (0...100_000_000).contains(damagedCount),
                      action.kind != "receipt" || number > 0 || damagedCount > 0 else {
                    store.error = "请输入有效的可售和残次数量"
                    return
                }
                body["damagedQty"] = damagedCount
                if action.kind == "count" { body["expectedDamaged"] = action.expectedDamaged }
            }
            body["damaged"] = damaged
        }
        if await store.command(body) { dismiss() }
    }
}
