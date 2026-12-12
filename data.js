"use strict";

// =============================================================================
// DATA.JS — lớp dữ liệu DÙNG CHUNG cho giao diện máy tính và điện thoại.
// Gồm: cấu trúc hóa đơn, lưu trữ (localStorage), tính tiền, đồng bộ Firebase.
// File này KHÔNG được đụng tới giao diện (không vẽ HTML, không đọc DOM).
// Mọi thao tác cần giao diện (báo toast, vẽ lại màn hình...) đi qua `hooks` bên dưới;
// mỗi giao diện (ui-desktop.js / ui-mobile.js) tự gán các hook này.
// Sửa cấu trúc dữ liệu ở đây thì cả hai giao diện cùng nhận được.
// =============================================================================

// Cầu nối sang giao diện. Mặc định không làm gì để lớp dữ liệu vẫn chạy được một mình.
const hooks = {
  toast() {},                      // hiện thông báo ngắn: (message, ms)
  copyText: async () => false,     // sao chép vào clipboard, trả về true/false
  confirm: message => window.confirm(message), // hỏi xác nhận (có thể trả về boolean hoặc Promise<boolean>)
  isTyping: () => false,           // giao diện báo "người dùng đang gõ dở"
  billsChanged() {},               // danh sách/tên/trạng thái hóa đơn đổi → vẽ lại phần đầu trang
  shareChanged() {},               // trạng thái chia sẻ đổi → vẽ lại hộp "Chia sẻ" (nếu đang mở)
  remoteApplied() {},              // hóa đơn đang xem vừa nhận thay đổi từ máy khác → vẽ lại toàn bộ
  openBill() {},                   // chuyển sang hóa đơn có mã (id)
};

// -----------------------------------------------------------------------------
// Config & state
// -----------------------------------------------------------------------------

const MIN_PEOPLE = 2;
const STORAGE_KEY = "bill-splitter-v3";
const OLD_STORAGE_KEY = "bill-splitter-v2";
const OLD_NOTE_KEY = "bill-splitter-note-v1";

// Nơi lưu hóa đơn chia sẻ (Firebase Realtime Database, không cần đăng nhập).
// Mỗi hóa đơn chia sẻ nằm ở /bills/<mã dài ngẫu nhiên>; chỉ ai biết mã mới đọc/ghi được.
const SHARE_DB_URL = "https://tinhtiendi-ee40a-default-rtdb.firebaseio.com";
const SHARE_CODE_RE = /^[a-z0-9]{16,40}$/;

const COLORS = [
  "#ee5f91", // hồng
  "#43b96b", // xanh lá
  "#f49a3f", // cam
  "#4a90e2", // xanh dương
  "#9b6bdf", // tím
  "#1fb5ad", // xanh ngọc
  "#e0584f", // đỏ
  "#a3a62f", // vàng olive
  "#a0785a", // nâu
];

// Dữ liệu: nhiều hóa đơn, mỗi hóa đơn có bộ người riêng.
// bill = { id, name, note, people: [{id,name,color}], data: { [personId]: { groups: [...] } } }
// group = { id, kind: "all" | "custom" | "advance", target, members, rows }
const app = { bills: [], activeId: null };

// -----------------------------------------------------------------------------
// Small helpers
// -----------------------------------------------------------------------------

function uid() {
  return Math.random().toString(36).slice(2, 9);
}

function activeBill() {
  return app.bills.find(bill => bill.id === app.activeId) || app.bills[0];
}

function pname(id) {
  const people = activeBill().people;
  const index = people.findIndex(person => person.id === id);
  if (index < 0) return "?";
  return people[index].name.trim() || `Người ${index + 1}`;
}

function pcolor(id) {
  return activeBill().people.find(person => person.id === id)?.color || "#888";
}

function emptyRow() {
  return { name: "", price: "" };
}

// -----------------------------------------------------------------------------
// Bill / people / group structure
// -----------------------------------------------------------------------------

function makeGroup(id, kind, target = null, members = null) {
  return { id, kind, target, members, rows: [emptyRow()] };
}

// Đảm bảo mỗi người có đủ nhóm cố định (chia tất cả, ứng tiền cho từng người còn lại)
// và dọn các nhóm "chia nhóm" cho khớp với danh sách người hiện tại.
function ensureGroups(bill) {
  const ids = bill.people.map(person => person.id);

  ids.forEach(pid => {
    const entry = (bill.data[pid] = bill.data[pid] || { groups: [] });
    const old = entry.groups || [];
    const find = id => old.find(group => group.id === id);
    const next = [];

    next.push(find("all") || makeGroup("all", "all"));

    ids
      .filter(other => other !== pid)
      .forEach(target => {
        next.push(
          find(`adv-${target}`) || makeGroup(`adv-${target}`, "advance", target),
        );
      });

    old
      .filter(group => group.kind === "custom")
      .forEach(group => {
        group.members = (group.members || []).filter(id => ids.includes(id));
        if (!group.members.includes(pid)) group.members.unshift(pid);
        if (group.members.length >= 2) next.push(group);
      });

    entry.groups = next;
  });

  Object.keys(bill.data).forEach(key => {
    if (!ids.includes(key)) delete bill.data[key];
  });
}

function generatedColor(index) {
  const hue = Math.round((index * 137.508 + 20) % 360);
  return `hsl(${hue}, 62%, 50%)`;
}

function firstFreeColor(bill) {
  const used = new Set(bill.people.map(person => person.color));
  const free = COLORS.find(color => !used.has(color));
  if (free) return free;

  let index = bill.people.length;
  let color = generatedColor(index);
  while (used.has(color)) {
    index += 1;
    color = generatedColor(index);
  }
  return color;
}

function nextDefaultName(bill) {
  const used = new Set(bill.people.map(person => person.name.trim().toUpperCase()));
  for (let code = 65; code <= 90; code += 1) {
    const letter = String.fromCharCode(code);
    if (!used.has(letter)) return letter;
  }
  return `Người ${bill.people.length + 1}`;
}

function nextColor(bill, person) {
  const others = new Set(
    bill.people.filter(p => p.id !== person.id).map(p => p.color),
  );
  const start = COLORS.indexOf(person.color);

  for (let step = 1; step <= COLORS.length; step += 1) {
    const color = COLORS[(start + step + COLORS.length) % COLORS.length];
    if (!others.has(color)) return color;
  }
  return COLORS[(start + 1 + COLORS.length) % COLORS.length];
}

function makeBill(name, names = ["A", "B", "C"]) {
  const bill = {
    id: uid(),
    name,
    mode: "pair",
    shared: false,
    owner: false,
    note: "",
    people: names.map((personName, index) => ({
      id: uid(),
      name: personName,
      color: COLORS[index % COLORS.length],
    })),
    data: {},
  };
  ensureGroups(bill);
  return bill;
}

// -----------------------------------------------------------------------------
// Persistence (+ chuyển dữ liệu cũ v2: Linh / Trang / Vương)
// -----------------------------------------------------------------------------

function sanitizeRows(rows) {
  return (rows || []).map(row => ({
    name: String(row?.name ?? ""),
    price: String(row?.price ?? ""),
  }));
}

// Đủ nhóm cố định cho mọi người + mỗi nhóm có đúng một dòng trống ở cuối
function finalizeBill(bill) {
  ensureGroups(bill);
  bill.people.forEach(person =>
    bill.data[person.id].groups.forEach(normalizeRows),
  );
  return bill;
}

function sanitizeBill(raw) {
  const bill = {
    id: String(raw?.id || uid()),
    name: String(raw?.name || "Hóa đơn"),
    mode: raw?.mode === "net" ? "net" : "pair",
    shared: raw?.shared === true,
    owner: raw?.shared === true && raw?.owner === true,
    note: String(raw?.note || ""),
    people: [],
    data: {},
  };

  (raw?.people || []).forEach((person, index) => {
    bill.people.push({
      id: String(person.id),
      name: String(person.name ?? ""),
      color: person.color || COLORS[index % COLORS.length],
    });
  });

  while (bill.people.length < MIN_PEOPLE) {
    bill.people.push({
      id: uid(),
      name: nextDefaultName(bill),
      color: firstFreeColor(bill),
    });
  }

  bill.people.forEach(person => {
    const groups = raw?.data?.[person.id]?.groups || [];
    bill.data[person.id] = {
      groups: groups
        .filter(group => ["all", "advance", "custom"].includes(group?.kind))
        .map(group => ({
          id: String(group.id),
          kind: group.kind,
          target: group.target ?? null,
          members: Array.isArray(group.members) ? group.members.map(String) : null,
          rows: sanitizeRows(group.rows),
        })),
    };
  });

  return finalizeBill(bill);
}

function migrateV2(saved) {
  const bill = makeBill("Hóa đơn 1", ["Linh", "Trang", "Vương"]);
  bill.note = localStorage.getItem(OLD_NOTE_KEY) || "";
  const idOf = name => bill.people.find(person => person.name === name)?.id;

  bill.people.forEach(person => {
    const oldGroups = saved?.people?.[person.name]?.groups || [];
    const groups = [];

    oldGroups.forEach(group => {
      const rows = sanitizeRows(group.rows);
      const gid = String(group.id || "");

      if (gid === "split3") {
        groups.push({ id: "all", kind: "all", target: null, members: null, rows });
      } else if (gid.startsWith("advance-")) {
        const target = idOf(gid.slice(8));
        if (target) {
          groups.push({ id: `adv-${target}`, kind: "advance", target, members: null, rows });
        }
      } else if (gid.startsWith("split-")) {
        const target = idOf(gid.slice(6));
        if (target) {
          groups.push({
            id: `c-${uid()}`,
            kind: "custom",
            target: null,
            members: [person.id, target],
            rows,
          });
        }
      }
    });

    bill.data[person.id] = { groups };
  });

  return finalizeBill(bill);
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);

    if (raw) {
      const saved = JSON.parse(raw);
      if (Array.isArray(saved?.bills) && saved.bills.length) {
        app.bills = saved.bills.map(sanitizeBill);
        app.activeId = app.bills.some(bill => bill.id === saved.activeId)
          ? saved.activeId
          : app.bills[0].id;
        return true;
      }
    }

    const old = localStorage.getItem(OLD_STORAGE_KEY);
    if (old) {
      const bill = migrateV2(JSON.parse(old));
      app.bills = [bill];
      app.activeId = bill.id;
      saveState();
      return true;
    }
  } catch (error) {
    console.warn("Không thể đọc dữ liệu đã lưu:", error);
  }
  return false;
}

// -----------------------------------------------------------------------------
// Hóa đơn chia sẻ: không cho sửa khi mất mạng (hóa đơn riêng vẫn sửa bình thường)
// -----------------------------------------------------------------------------
const net = { ok: true, toastAt: 0 };

function netOnline() {
  return navigator.onLine !== false && net.ok;
}

// Kiểm tra nhanh có ra được tới Firebase không (Wi-Fi không có internet vẫn báo "online").
// mode "no-cors": chỉ cần có phản hồi là coi như có mạng, không bị chặn vì CORS.
async function probeNet() {
  if (navigator.onLine === false) {
    net.ok = false;
    return;
  }

  const target = app.bills.find(bill => bill.shared);
  if (!target) {
    net.ok = true;
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);

  try {
    await fetch(`${dbUrl(target.id)}?shallow=true`, { mode: "no-cors", cache: "no-store", signal: controller.signal });
    net.ok = true;
  } catch (error) {
    net.ok = false;
  } finally {
    clearTimeout(timer);
  }
}

// Gọi mỗi lần lưu. Khi đang offline mà hóa đơn chia sẻ đang xem bị đổi so với
// bản hợp lệ gần nhất thì hoàn lại bản đó và báo cho người dùng.
function guardOfflineSharedEdit() {
  const bill = activeBill();
  if (!bill?.shared) return;

  const good = sync.good.get(bill.id);
  if (!good) return;

  if (netOnline()) {
    sync.good.set(bill.id, shareUnits(bill));
    return;
  }

  const now = shareUnits(bill);
  if (unitKeys(now, good).every(key => sameUnit(now[key], good[key]))) return;

  Object.assign(bill, sanitizeBill({
    ...unitsToPayload(good),
    id: bill.id,
    mode: bill.mode,
    shared: true,
    owner: bill.owner,
  }));

  if (Date.now() - net.toastAt > 2500) {
    net.toastAt = Date.now();
    hooks.toast("Không thể chỉnh sửa hóa đơn chia sẻ khi offline.", 3500);
  }

  setTimeout(() => hooks.remoteApplied(), 0);
}

function saveState() {
  guardOfflineSharedEdit();

  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ bills: app.bills, activeId: app.activeId }),
    );
  } catch (error) {
    console.warn("Không thể lưu dữ liệu:", error);
  }

  queuePush();
}

function initState() {
  const bill = makeBill("Hóa đơn 1");
  app.bills = [bill];
  app.activeId = bill.id;
}

// -----------------------------------------------------------------------------
// Money & group calculations
// -----------------------------------------------------------------------------

function parseMoney(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits ? Number(digits) : 0;
}

function formatInput(value) {
  const amount = parseMoney(value);
  return amount ? amount.toLocaleString("vi-VN") : "";
}

function formatMoney(value) {
  if (!Number.isFinite(value) || Math.abs(value) < 0.000001) return "—";

  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;

  return rounded.toLocaleString("vi-VN", {
    minimumFractionDigits: Number.isInteger(rounded) ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

function normalizeRows(group) {
  const filledRows = group.rows.filter(
    row => row.name.trim() !== "" || parseMoney(row.price) > 0,
  );

  group.rows = [...filledRows, emptyRow()];
}

function groupTotal(group) {
  return group.rows.reduce((sum, row) => sum + parseMoney(row.price), 0);
}

// Phần mỗi người: làm tròn đến đồng ngay khi tính, nên mọi số phía sau đều là số nguyên.
// Phần lệch (nếu có) do người trả tiền chịu.
function splitShare(total, count) {
  return Math.round(total / count);
}

function groupShare(bill, group) {
  const total = groupTotal(group);

  if (group.kind === "all") return splitShare(total, bill.people.length);
  if (group.kind === "custom") return splitShare(total, group.members.length);
  return total;
}

function isGroupActive(group) {
  return (
    groupTotal(group) > 0 ||
    group.rows.some(row => row.name.trim() !== "")
  );
}

function groupTitle(bill, group) {
  if (group.kind === "all") return `Chia chung (${bill.people.length})`;
  if (group.kind === "custom") return `Chia nhóm (${group.members.length})`;
  return `Ứng tiền cho ${pname(group.target)}`;
}

function groupDetailTitle(bill, group) {
  if (group.kind === "custom") {
    return `Chia ${group.members.map(pname).join(", ")}`;
  }
  return groupTitle(bill, group);
}

// -----------------------------------------------------------------------------
// Debt calculation
// -----------------------------------------------------------------------------

function createMatrix(ids, defaultValueFactory) {
  const matrix = {};

  ids.forEach(rowId => {
    matrix[rowId] = {};
    ids.forEach(columnId => {
      matrix[rowId][columnId] = defaultValueFactory();
    });
  });

  return matrix;
}

function buildRawDebtData(bill) {
  const ids = bill.people.map(person => person.id);
  const debts = createMatrix(ids, () => 0);
  const grouped = createMatrix(ids, () => []);

  bill.people.forEach(payer => {
    bill.data[payer.id].groups.forEach(group => {
      const total = groupTotal(group);
      if (total <= 0) return;

      let debtors;
      let owed = total;

      if (group.kind === "all") {
        debtors = ids.filter(id => id !== payer.id);
        owed = splitShare(total, ids.length);
      } else if (group.kind === "custom") {
        debtors = group.members.filter(id => id !== payer.id);
        owed = splitShare(total, group.members.length);
      } else {
        debtors = [group.target];
      }

      debtors.forEach(debtor => {
        if (!(debtor in debts)) return;
        debts[debtor][payer.id] += owed;
        grouped[debtor][payer.id].push({
          groupTitle: groupDetailTitle(bill, group),
          amount: owed,
        });
      });
    });
  });

  return { debts, grouped };
}

function buildNetDebtData(bill) {
  const ids = bill.people.map(person => person.id);
  const raw = buildRawDebtData(bill);
  const net = createMatrix(ids, () => 0);

  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      const a = ids[i];
      const b = ids[j];
      const difference = raw.debts[a][b] - raw.debts[b][a];

      if (difference > 0.005) net[a][b] = difference;
      if (difference < -0.005) net[b][a] = -difference;
    }
  }

  return { raw, net };
}

// -----------------------------------------------------------------------------
// Trả gộp: bù trừ chéo tất cả mọi người
// -----------------------------------------------------------------------------

function buildSettledData(bill) {
  const ids = bill.people.map(person => person.id);
  const pair = buildNetDebtData(bill); // nợ từng cặp (đã bù trừ giữa 2 người)
  const EPS = 0.005;
  const TINY = 1e-9;

  // Mỗi cạnh x→y (x nợ y) giữ danh sách "mảnh" kèm đường đi để hiện chi tiết
  const edges = new Map();
  const keyOf = (x, y) => `${x}|${y}`;
  const weight = (x, y) =>
    (edges.get(keyOf(x, y)) || []).reduce((sum, piece) => sum + piece.amount, 0);

  const take = (x, y, amount) => {
    const list = edges.get(keyOf(x, y)) || [];
    const taken = [];
    let need = amount;

    while (need > TINY && list.length) {
      const piece = list[0];
      const used = Math.min(piece.amount, need);
      taken.push({ path: piece.path, amount: used });
      piece.amount -= used;
      need -= used;
      if (piece.amount <= TINY) list.shift();
    }

    if (!list.length) edges.delete(keyOf(x, y));
    return taken;
  };

  const put = (x, y, pieces) => {
    const list = edges.get(keyOf(x, y)) || [];
    list.push(...pieces);
    edges.set(keyOf(x, y), list);
  };

  // Nối 2 đoạn đường có cùng tổng tiền: x→…→y và y→…→z thành x→…→y→…→z
  const join = (first, second) => {
    const A = first.map(piece => ({ ...piece }));
    const B = second.map(piece => ({ ...piece }));
    const out = [];

    while (A.length && B.length) {
      const m = Math.min(A[0].amount, B[0].amount);
      out.push({ path: [...A[0].path, ...B[0].path.slice(1)], amount: m });
      A[0].amount -= m;
      B[0].amount -= m;
      if (A[0].amount <= TINY) A.shift();
      if (B[0].amount <= TINY) B.shift();
    }

    return out;
  };

  ids.forEach(debtor => {
    ids.forEach(receiver => {
      const value = pair.net[debtor][receiver];
      if (value > EPS) put(debtor, receiver, [{ path: [debtor, receiver], amount: value }]);
    });
  });

  // Rút gọn qua trạm trung gian: x nợ y, y nợ z  =>  x nợ z
  let guard = 0;
  let changed = true;

  while (changed && guard < 50000) {
    changed = false;

    for (const y of ids) {
      const x = ids.find(id => id !== y && weight(id, y) > EPS);
      const z = ids.find(id => id !== y && weight(y, id) > EPS);
      if (!x || !z) continue;

      guard += 1;
      changed = true;

      const m = Math.min(weight(x, y), weight(y, z));
      const first = take(x, y, m);
      const second = take(y, z, m);

      if (x !== z) {
        put(x, z, join(first, second));

        // x nợ z và z nợ x cùng lúc thì triệt tiêu phần chung
        const back = Math.min(weight(x, z), weight(z, x));
        if (back > TINY) {
          take(x, z, back);
          take(z, x, back);
        }
      }
      break;
    }
  }

  const net = createMatrix(ids, () => 0);
  const paths = new Map();

  edges.forEach((pieces, key) => {
    const [x, y] = key.split("|");
    const total = pieces.reduce((sum, piece) => sum + piece.amount, 0);
    if (total <= EPS) return;

    net[x][y] = total;

    const merged = new Map();
    pieces.forEach(piece => {
      const id = piece.path.join(">");
      const old = merged.get(id);
      if (old) old.amount += piece.amount;
      else merged.set(id, { path: piece.path, amount: piece.amount });
    });
    paths.set(key, [...merged.values()].filter(piece => piece.amount > TINY));
  });

  return { net, paths };
}

// -----------------------------------------------------------------------------
// Chia sẻ & đồng bộ (Firebase Realtime Database qua REST + EventSource)
// -----------------------------------------------------------------------------

const sync = {
  sources: new Map(), // id -> EventSource đang lắng nghe
  base: new Map(), // id -> các phần (units) đã đồng bộ với Firebase lần gần nhất
  good: new Map(), // id -> bản hợp lệ gần nhất của hóa đơn chia sẻ (để hoàn lại khi sửa lúc mất mạng)
  pushTimers: new Map(), // id -> hẹn giờ đẩy lên
  pushing: new Set(), // id đang đẩy lên
  fetchTimers: new Map(), // id -> hẹn giờ kéo về
  failing: false, // đã báo lỗi mạng chưa (tránh báo lặp)
  typedAt: 0, // lần gõ phím gần nhất
};

const SHARE_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";

function generateShareCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  return Array.from(bytes, byte => SHARE_CHARS[byte % SHARE_CHARS.length]).join("");
}

function shareLink(id) {
  // Trỏ về thư mục gốc (không kèm index.html / mobile.html) để máy nào mở link cũng tự vào đúng giao diện.
  return `${new URL("./", location.href).href}#b=${id}`;
}

function parseShareCode(text) {
  const value = String(text ?? "").trim().toLowerCase();
  const match = /[#?&]b=([a-z0-9]+)/.exec(value);
  const code = match ? match[1] : value;
  return SHARE_CODE_RE.test(code) ? code : null;
}

// ---- Gọi Firebase ----
function dbUrl(id) {
  return `${SHARE_DB_URL}/bills/${encodeURIComponent(id)}.json`;
}

async function dbRequest(id, method, body) {
  const response = await fetch(dbUrl(id), {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

const dbGet = id => dbRequest(id, "GET");
const dbPut = (id, body) => dbRequest(id, "PUT", body);
const dbPatch = (id, body) => dbRequest(id, "PATCH", body);
const dbDelete = id => dbRequest(id, "DELETE");

// ---- Dữ liệu chia sẻ ----
// Hóa đơn được tách thành các "phần": name, note, people và data/<id người>.
// Chỉ phần nào bạn đổi mới được gửi lên, nên hai người sửa hai phần khác nhau không đè nhau.
// (Chế độ Trả riêng/Trả gộp là của riêng mỗi máy, không chia sẻ.)
function sharePayload(bill) {
  const clean = sanitizeBill(JSON.parse(JSON.stringify(bill)));
  return { name: clean.name, note: clean.note, people: clean.people, data: clean.data };
}

function payloadToUnits(payload) {
  const units = { name: payload.name, note: payload.note, people: payload.people };
  Object.entries(payload.data).forEach(([pid, value]) => {
    units[`data/${pid}`] = value;
  });
  return units;
}

const shareUnits = bill => payloadToUnits(sharePayload(bill));

function unitsToPayload(units) {
  const data = {};

  Object.entries(units).forEach(([key, value]) => {
    if (key.startsWith("data/")) data[key.slice(5)] = value;
  });

  return { name: units.name, note: units.note, people: units.people, data };
}

const sameUnit = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function unitKeys(...maps) {
  return [...new Set(maps.flatMap(map => Object.keys(map)))];
}

// Firebase biến mảng thành object và bỏ giá trị rỗng, nên chuẩn hóa lại khi đọc về
function toArray(value) {
  if (Array.isArray(value)) return value;
  return value && typeof value === "object" ? Object.values(value) : [];
}

function fromRemote(raw) {
  const data = {};

  Object.entries(raw?.data || {}).forEach(([pid, entry]) => {
    data[pid] = {
      groups: toArray(entry?.groups).map(group => ({
        ...group,
        members: group?.members ? toArray(group.members) : null,
        rows: toArray(group?.rows),
      })),
    };
  });

  return {
    name: raw?.name,
    note: raw?.note,
    people: toArray(raw?.people),
    data,
  };
}

function findBill(id) {
  return app.bills.find(bill => bill.id === id);
}

// ---- Đẩy lên (chỉ các phần đã đổi) ----
function queuePush() {
  const bill = activeBill();
  if (bill?.shared) schedulePush(bill.id);
}

function schedulePush(id, delay = 400) {
  clearTimeout(sync.pushTimers.get(id));
  sync.pushTimers.set(id, setTimeout(() => pushNow(id), delay));
}

async function pushNow(id) {
  sync.pushTimers.delete(id);

  const bill = findBill(id);
  if (!bill?.shared) return;

  if (sync.pushing.has(id)) {
    schedulePush(id, 300);
    return;
  }

  const local = shareUnits(bill);
  const base = sync.base.get(id) || {};
  const body = {};

  unitKeys(local, base).forEach(key => {
    if (!sameUnit(local[key], base[key])) body[key] = local[key] === undefined ? null : local[key];
  });

  if (!Object.keys(body).length) return;

  sync.pushing.add(id);

  try {
    await dbPatch(id, body);

    const next = { ...(sync.base.get(id) || {}) };
    Object.entries(body).forEach(([key, value]) => {
      if (value === null) delete next[key];
      else next[key] = value;
    });
    sync.base.set(id, next);
    sync.failing = false;
  } catch (error) {
    if (!sync.failing) hooks.toast("Chưa đồng bộ được, app sẽ tự thử lại.");
    sync.failing = true;
    schedulePush(id, 5000);
  } finally {
    sync.pushing.delete(id);
  }
}


// ---- Kéo về và ghép với phần đang sửa ----
function scheduleFetch(id, delay = 150) {
  clearTimeout(sync.fetchTimers.get(id));
  sync.fetchTimers.set(id, setTimeout(() => fetchAndApply(id), delay));
}

async function fetchAndApply(id) {
  sync.fetchTimers.delete(id);

  try {
    applyRemote(id, await dbGet(id));
    sync.failing = false;
  } catch (error) {
    // mất mạng: bỏ qua, sẽ cập nhật lại khi kết nối trở lại
  }
}

function applyRemote(id, raw) {
  const bill = findBill(id);
  if (!bill?.shared) return;

  if (raw === null) {
    bill.shared = false;
    bill.owner = false;
    disconnectBill(id);
    saveState();
    hooks.billsChanged();
    hooks.shareChanged();
    hooks.toast("Hóa đơn này đã ngừng chia sẻ. Bản trong máy bạn vẫn được giữ.");
    return;
  }

  const remote = shareUnits(sanitizeBill({ ...fromRemote(raw), id }));
  const local = shareUnits(bill);
  const base = sync.base.get(id) || {};

  // Phần nào máy mình đã đổi mà chưa đẩy lên thì giữ của mình, còn lại lấy từ Firebase
  const merged = {};
  const nextBase = {};
  let hasLocalChange = false;

  unitKeys(remote, local, base).forEach(key => {
    const localChanged = !sameUnit(local[key], base[key]);
    const mergedValue = localChanged ? local[key] : remote[key];
    const baseValue = localChanged ? base[key] : remote[key];

    if (localChanged) hasLocalChange = true;
    if (mergedValue !== undefined) merged[key] = mergedValue;
    if (baseValue !== undefined) nextBase[key] = baseValue;
  });

  const unchanged = unitKeys(merged, local).every(key => sameUnit(merged[key], local[key]));

  if (unchanged) {
    sync.base.set(id, nextBase);
    if (hasLocalChange) schedulePush(id);
    return;
  }

  // Đang gõ dở thì chờ, không làm mất chữ
  if (id === app.activeId && hooks.isTyping()) {
    scheduleFetch(id, 1200);
    return;
  }

  const next = sanitizeBill({
    ...unitsToPayload(merged),
    id,
    mode: bill.mode,
    shared: true,
    owner: bill.owner,
  });

  app.bills[app.bills.indexOf(bill)] = next;
  sync.base.set(id, nextBase);
  sync.good.set(id, shareUnits(next));
  saveState();
  if (hasLocalChange) schedulePush(id);

  if (id === app.activeId) hooks.remoteApplied();
  else hooks.billsChanged();
}

// ---- Lắng nghe thay đổi từ người khác ----
function connectBill(bill) {
  const id = bill.id;
  if (typeof EventSource === "undefined" || sync.sources.has(id)) return;

  if (!sync.base.has(id)) sync.base.set(id, shareUnits(bill));
  if (!sync.good.has(id)) sync.good.set(id, shareUnits(bill));

  const source = new EventSource(dbUrl(id));
  const onChange = () => scheduleFetch(id);

  source.addEventListener("put", onChange);
  source.addEventListener("patch", onChange);
  sync.sources.set(id, source);
}

function disconnectBill(id) {
  sync.sources.get(id)?.close();
  sync.sources.delete(id);
  sync.base.delete(id);
  sync.good.delete(id);
  clearTimeout(sync.pushTimers.get(id));
  clearTimeout(sync.fetchTimers.get(id));
  sync.pushTimers.delete(id);
  sync.fetchTimers.delete(id);
}

// ---- Thao tác chia sẻ ----
async function enableShare() {
  const bill = activeBill();
  const code = generateShareCode();

  try {
    await dbPut(code, sharePayload(bill));
  } catch (error) {
    hooks.toast(`Không bật được chia sẻ (${error.message}). Kiểm tra mạng và quy tắc Firebase.`, 5000);
    return;
  }

  bill.id = code;
  bill.shared = true;
  bill.owner = true;
  app.activeId = code;
  sync.base.set(code, shareUnits(bill));

  connectBill(bill);
  saveState();
  hooks.billsChanged();
  hooks.shareChanged();

  const copied = await hooks.copyText(shareLink(code));
  hooks.toast(copied ? "Đã bật chia sẻ và sao chép link." : "Đã bật chia sẻ. Hãy sao chép link bên dưới.");
}

async function stopShare() {
  const bill = activeBill();
  if (!bill.shared || !bill.owner) return;

  if (!(await hooks.confirm("Ngừng chia sẻ? Những người có link sẽ không xem hay sửa được nữa. Bản trong máy bạn vẫn được giữ."))) {
    return;
  }

  try {
    await dbDelete(bill.id);
  } catch (error) {
    hooks.toast(`Không ngừng được chia sẻ (${error.message}).`, 5000);
    return;
  }

  disconnectBill(bill.id);
  bill.shared = false;
  bill.owner = false;
  saveState();
  hooks.billsChanged();
  hooks.shareChanged();
  hooks.toast("Đã ngừng chia sẻ.");
}

async function joinBill(code) {
  if (findBill(code)) {
    hooks.openBill(code);
    hooks.toast("Hóa đơn này đã có trong danh sách của bạn.");
    return true;
  }

  hooks.toast("Đang tải hóa đơn…", 8000);

  let raw;
  try {
    raw = await dbGet(code);
  } catch (error) {
    hooks.toast("Không kết nối được. Kiểm tra mạng rồi thử lại.", 5000);
    return false;
  }

  if (!raw) {
    hooks.toast("Không tìm thấy hóa đơn: mã sai hoặc người chia sẻ đã dừng.", 5000);
    return false;
  }

  const bill = sanitizeBill({ ...fromRemote(raw), id: code, shared: true, owner: false });
  app.bills.push(bill);
  sync.base.set(code, shareUnits(bill));
  connectBill(bill);
  hooks.openBill(code);
  hooks.toast(`Đã thêm hóa đơn "${bill.name}".`);
  return true;
}

function handleShareHash() {
  const match = /^#b=([a-z0-9]+)$/i.exec(location.hash);
  if (!match) return;

  history.replaceState(null, "", location.href.split("#")[0]);

  const code = match[1].toLowerCase();
  if (SHARE_CODE_RE.test(code)) joinBill(code);
  else hooks.toast("Link chia sẻ không hợp lệ.");
}

function startSync() {
  document.addEventListener("input", () => {
    sync.typedAt = Date.now();
  }, true);

  app.bills.filter(bill => bill.shared).forEach(connectBill);

  window.addEventListener("hashchange", handleShareHash);
  window.addEventListener("offline", () => {
    net.ok = false;
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) probeNet();
  });
  setInterval(() => {
    if (!document.hidden) probeNet();
  }, 10000);
  probeNet();
  window.addEventListener("online", () => {
    probeNet();
    app.bills
      .filter(bill => bill.shared)
      .forEach(bill => {
        scheduleFetch(bill.id);
        schedulePush(bill.id, 100);
      });
  });

  handleShareHash();
}

// -----------------------------------------------------------------------------
// Chạy khi mất mạng (service worker) — dùng chung cho cả hai giao diện
// -----------------------------------------------------------------------------

// Cho phép cài như app và chạy khi mất mạng (chỉ hoạt động trên https hoặc localhost).
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  });
}
