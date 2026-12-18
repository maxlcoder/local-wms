import SwiftUI

private struct Session: Decodable { let token: String; let name: String }
private struct Failure: Decodable { let error: String }
private struct Inventory: Decodable {
    var warehouses: [Warehouse] = []
    var products: [Product] = []
}
private struct Warehouse: Decodable, Identifiable {
    let id: String
    let name: String
    let type: String
    let stock: [String: Int]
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
}
private struct Movement: Decodable, Identifiable {
    let id: String
    let sku: String
    let kind: String
    let qty: Int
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
    @Published var inventory = Inventory()
    @Published var error: String?
    @Published var busy = false
    var server = "http://localhost:8080"

    private func request<T: Decodable>(_ path: String, body: [String: Any]? = nil) async throws -> T {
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
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw APIError(message: (try? JSONDecoder().decode(Failure.self, from: data).error) ?? "服务请求失败")
        }
        return try JSONDecoder().decode(T.self, from: data)
    }

    private func perform(_ operation: () async throws -> Void) async -> Bool {
        guard !busy else { return false }
        busy = true
        defer { busy = false }
        do { try await operation(); return true }
        catch { self.error = error.localizedDescription; return false }
    }

    func authenticate(name: String, password: String, register: Bool) async {
        await perform {
            session = try await request(register ? "register" : "login", body: ["name": name, "password": password])
            do { inventory = try await request("state") }
            catch { session = nil; throw error }
        }
    }

    func refresh() async {
        await perform { inventory = try await request("state") }
    }

    func command(_ body: [String: Any]) async -> Bool {
        await perform { inventory = try await request("commands", body: body) }
    }

    func signOut() async {
        await perform {
            guard let session, let url = URL(string: server.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + "/api/logout") else { return }
            var request = URLRequest(url: url)
            request.httpMethod = "POST"
            request.setValue("Bearer " + session.token, forHTTPHeaderField: "Authorization")
            let (_, response) = try await URLSession.shared.data(for: request)
            guard let status = (response as? HTTPURLResponse)?.statusCode, status == 204 || status == 401 else {
                throw APIError(message: "无法注销当前会话")
            }
            self.session = nil
            inventory = Inventory()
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
    var limit: Int = 100_000_000
    var title: String {
        ["warehouse":"创建仓库", "product":"新建规格", "attach":"从商品库添加",
         "receipt":"入库", "sale":"销售", "count":"盘点", "return":"退货"][kind] ?? kind
    }
}

@main struct LocalWMSApp: App {
    var body: some Scene { WindowGroup { Home() } }
}

private struct Home: View {
    @StateObject private var store = InventoryStore()
    @State private var server = "http://localhost:8080"
    @State private var name = ""
    @State private var password = ""
    @State private var selected = ""
    @State private var query = ""
    @State private var action: Action?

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
                if store.session != nil {
                    ToolbarItem(placement: .navigationBarTrailing) {
                        Button("退出") { Task { await store.signOut() } }.disabled(store.busy)
                    }
                }
            }
            .sheet(item: $action) { action in ActionForm(action: action, store: store) }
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
                Button("登录") { authenticate(register: false) }
                Button("注册") { authenticate(register: true) }
            }.disabled(store.busy || name.isEmpty || password.count < 8)
        }
    }

    private func authenticate(register: Bool) {
        store.server = server
        Task { await store.authenticate(name: name, password: password, register: register) }
    }

    private var stock: some View {
        List {
            Section("仓库") {
                if let warehouse {
                    Picker("当前仓库", selection: Binding(get: { warehouse.id }, set: { selected = $0 })) {
                        ForEach(store.inventory.warehouses) { item in Text(item.name + " · " + item.type).tag(item.id) }
                    }
                }
                Button("创建仓库") { action = Action(kind: "warehouse") }
            }
            if let warehouse {
                Section("商品库存") {
                    Button("新建商品规格") { action = Action(kind: "product", warehouse: warehouse.id) }
                    Button("从商品库添加") { action = Action(kind: "attach", warehouse: warehouse.id) }
                    ForEach(store.inventory.products.filter { product in
                        warehouse.stock[product.id] != nil && (query.isEmpty ||
                            [product.name, product.code, product.spec, product.barcode].contains { $0.localizedCaseInsensitiveContains(query) })
                    }) { product in
                        productRow(product, warehouse: warehouse)
                    }
                }
                Section("库存流水") {
                    ForEach(Array(warehouse.events.reversed())) { event in
                        let labels = ["receipt":"入库", "sale":"销售", "count":"盘点", "return":"退货", "damaged_return":"残次退货"]
                        let product = store.inventory.products.first { $0.id == event.sku }
                        VStack(alignment: .leading) {
                            Text((labels[event.kind] ?? event.kind) + " · " + (product?.name ?? ""))
                            Text("\(event.before) → \(event.after)，数量 \(event.qty)").foregroundStyle(.secondary)
                            if event.kind == "sale" && event.qty > event.returned {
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
            Text(product.name).font(.headline)
            Text(product.code + " · " + product.spec).foregroundStyle(.secondary)
            Text("\(quantity) \(product.unit)").foregroundStyle(quantity <= product.threshold ? Color.red : Color.primary)
            HStack {
                ForEach(["receipt", "sale", "count"], id: \.self) { kind in
                    let operation = Action(kind: kind, warehouse: warehouse.id, product: product.id, expected: quantity)
                    Button(operation.title) { action = operation }
                }
            }.buttonStyle(.borderless)
        }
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
                            store.inventory.warehouses.first { $0.id == action.warehouse }?.stock[product.id] == nil
                        }) { product in Text(product.name + " · " + product.spec).tag(product.id) }
                    }
                default:
                    TextField(action.kind == "count" ? "实盘数量" : "数量", text: $quantity).keyboardType(.numberPad)
                    TextField("备注", text: $note)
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
            guard let number = Int(quantity), number >= (action.kind == "count" ? 0 : 1), number <= action.limit else {
                store.error = "请输入有效数量"
                return
            }
            body["qty"] = number
            body["sku"] = action.product
            body["sale"] = action.sale
            body["note"] = note
            body["expected"] = action.expected
            body["damaged"] = damaged
        }
        if await store.command(body) { dismiss() }
    }
}
