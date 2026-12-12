"use strict";

// =============================================================================
// UI-DESKTOP.JS — giao diện MÁY TÍNH (trang index.html).
// Cần nạp SAU data.js (dùng chung các hàm dữ liệu, tính tiền, đồng bộ).
// =============================================================================

const ui = {
  editing: null,
  expandedAll: false,
  expanded: new Set(),
  openMembers: new Set(), // các nhóm "chia nhóm" đang mở chế độ chọn người
  openPeople: new Set(), // người đã có thẻ riêng (giữ thẻ đến khi tải lại)
  openDebtors: new Set(), // người trả đang xổ ra trong bảng Tổng
  filterPerson: null, // lọc bảng Tổng theo một người
};

// -----------------------------------------------------------------------------
// Small helpers (giao diện)
// -----------------------------------------------------------------------------

function cloneTemplate(id) {
  return document.getElementById(id).content.firstElementChild.cloneNode(true);
}

function setEditing(pid, groupId, rowIndex, isNew) {
  ui.editing = { pid, groupId, rowIndex, isNew };
}

function clearEditing() {
  ui.editing = null;
}

function isEditingGroup(pid, groupId) {
  return Boolean(
    ui.editing && ui.editing.pid === pid && ui.editing.groupId === groupId,
  );
}

function isEditing(pid, groupId, rowIndex) {
  return isEditingGroup(pid, groupId) && ui.editing.rowIndex === rowIndex;
}

// Bật/tắt một phần tử trong Set
function toggleSet(set, value) {
  if (set.has(value)) set.delete(value);
  else set.add(value);
}

// Tên người có màu, dùng trong bảng Tổng
function pnHtml(id) {
  return `<span class="pn" style="color:${pcolor(id)}">${escapeHtml(pname(id))}</span>`;
}

function closeTypeMenu(menu) {
  menu.hidden = true;
  menu
    .closest(".type-adder-wrap")
    ?.querySelector(".type-tray-toggle")
    ?.setAttribute("aria-expanded", "false");
}

function closeOtherTypeMenus(currentMenu) {
  document.querySelectorAll(".type-menu").forEach(menu => {
    if (menu !== currentMenu) closeTypeMenu(menu);
  });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

// -----------------------------------------------------------------------------
// Main rendering
// -----------------------------------------------------------------------------

function renderApp() {
  renderPeople();
  renderResult();
}

function renderAll() {
  renderHeader();
  renderApp();
  loadNote();
}

// -----------------------------------------------------------------------------
// Header: chọn hóa đơn, người tham gia
// -----------------------------------------------------------------------------

function renderHeader() {
  const bill = activeBill();
  const select = document.getElementById("billSelect");

  select.innerHTML = "";
  app.bills.forEach(item => {
    const option = document.createElement("option");
    option.value = item.id;
    option.textContent = item.shared ? `🔗 ${item.name}` : item.name;
    option.selected = item.id === bill.id;
    select.appendChild(option);
  });

  document.getElementById("peopleCount").textContent = String(bill.people.length);
  document.getElementById("shareBtn").classList.toggle("is-on", bill.shared);
}

// Thu gọn mọi mục đang xổ ra trong bảng Tổng
function resetResultState() {
  ui.expandedAll = false;
  ui.expanded = new Set();
  ui.openDebtors = new Set();
}

function resetViewState() {
  clearEditing();
  resetResultState();
  ui.openPeople = new Set();
  ui.filterPerson = null;
}

function switchBill(id) {
  app.activeId = id;
  resetViewState();
  saveState();
  renderAll();
  if (!document.getElementById("peoplePopover").hidden) renderPeoplePopover();
}

function newBill() {
  const bill = makeBill(`Hóa đơn ${app.bills.length + 1}`);
  app.bills.push(bill);
  switchBill(bill.id);
  setPeopleOpen(true);
}

function renameBill() {
  const bill = activeBill();
  const name = prompt("Tên hóa đơn:", bill.name);
  if (name === null) return;

  bill.name = name.trim() || bill.name;
  saveState();
  renderHeader();
}

function deleteBill() {
  const bill = activeBill();

  const warning = bill.shared
    ? `Xóa hóa đơn "${bill.name}" khỏi máy này? Dữ liệu chung vẫn còn cho những người khác.`
    : `Xóa hóa đơn "${bill.name}"?`;

  if (!confirm(warning)) return;
  disconnectBill(bill.id);

  if (app.bills.length === 1) {
    const fresh = makeBill("Hóa đơn 1");
    app.bills = [fresh];
    switchBill(fresh.id);
    return;
  }

  app.bills = app.bills.filter(item => item.id !== bill.id);
  switchBill(app.bills[0].id);
}

function setPeopleOpen(open) {
  const popover = document.getElementById("peoplePopover");
  popover.hidden = !open;
  document.getElementById("peopleBtn").setAttribute("aria-expanded", String(open));
  if (open) renderPeoplePopover();
}

function hasDataInvolving(bill, pid) {
  const own = bill.data[pid]?.groups.some(isGroupActive);
  if (own) return true;

  return bill.people.some(
    payer =>
      payer.id !== pid &&
      bill.data[payer.id].groups.some(
        group =>
          isGroupActive(group) &&
          (group.kind === "all" ||
            group.target === pid ||
            group.members?.includes(pid)),
      ),
  );
}

function addPerson() {
  const bill = activeBill();
  bill.people.push({
    id: uid(),
    name: nextDefaultName(bill),
    color: firstFreeColor(bill),
  });
  ensureGroups(bill);
  saveState();
  renderHeader();
  renderApp();
  renderPeoplePopover(bill.people[bill.people.length - 1].id);
}

function removePerson(pid) {
  const bill = activeBill();
  if (bill.people.length <= MIN_PEOPLE) return;

  if (
    hasDataInvolving(bill, pid) &&
    !confirm(`${pname(pid)} đang có khoản chi liên quan. Xóa người này?`)
  ) {
    return;
  }

  bill.people = bill.people.filter(person => person.id !== pid);
  ensureGroups(bill);
  clearEditing();
  ui.expanded = new Set();
  saveState();
  renderHeader();
  renderApp();
  renderPeoplePopover();
}

function renderPeoplePopover(focusId) {
  const popover = document.getElementById("peoplePopover");
  const bill = activeBill();
  popover.innerHTML = "";

  const title = document.createElement("div");
  title.className = "pop-title";
  title.textContent = `Người tham gia (${bill.people.length})`;
  popover.appendChild(title);

  const list = document.createElement("div");
  list.className = "pop-list";

  bill.people.forEach((person, index) => {
    const row = document.createElement("div");
    row.className = "pop-row";

    const dot = document.createElement("button");
    dot.type = "button";
    dot.className = "pop-dot";
    dot.title = "Đổi màu";
    dot.setAttribute("aria-label", "Đổi màu");
    dot.style.background = person.color;
    dot.addEventListener("click", () => {
      person.color = nextColor(bill, person);
      dot.style.background = person.color;
      saveState();
      renderApp();
    });

    const input = document.createElement("input");
    input.type = "text";
    input.className = "pop-input";
    input.value = person.name;
    input.placeholder = `Người ${index + 1}`;
    input.maxLength = 24;
    input.autocomplete = "off";
    input.dataset.id = person.id;
    input.addEventListener("input", () => {
      person.name = input.value;
      saveState();
      renderApp();
    });
    input.addEventListener("keydown", event => {
      if (event.key === "Enter") setPeopleOpen(false);
    });

    const del = document.createElement("button");
    del.type = "button";
    del.className = "pop-del";
    del.textContent = "×";
    del.title = "Xóa người";
    del.setAttribute("aria-label", "Xóa người");
    del.disabled = bill.people.length <= MIN_PEOPLE;
    del.addEventListener("click", () => removePerson(person.id));

    row.append(dot, input, del);
    list.appendChild(row);
  });

  popover.appendChild(list);

  const actions = document.createElement("div");
  actions.className = "pop-actions";

  const add = document.createElement("button");
  add.type = "button";
  add.className = "pop-add";
  add.textContent = "＋ Thêm người";
  add.addEventListener("click", addPerson);

  const done = document.createElement("button");
  done.type = "button";
  done.className = "pop-done";
  done.textContent = "Xong";
  done.addEventListener("click", () => setPeopleOpen(false));

  actions.append(add, done);
  popover.appendChild(actions);

  if (focusId) {
    const target = popover.querySelector(`.pop-input[data-id="${CSS.escape(focusId)}"]`);
    target?.focus();
    target?.select();
  }
}

// -----------------------------------------------------------------------------
// Người + nhóm chi
// -----------------------------------------------------------------------------

// Nhóm có dữ liệu, hoặc đang được nhập dở
function isGroupShown(pid, group) {
  return isGroupActive(group) || isEditingGroup(pid, group.id);
}

function personHasCard(bill, person) {
  const entry = bill.data[person.id];

  return (
    ui.openPeople.has(person.id) ||
    ui.editing?.pid === person.id ||
    entry.groups.some(isGroupActive)
  );
}

function openPersonCard(person) {
  const bill = activeBill();
  ui.openPeople.add(person.id);

  const group = bill.data[person.id].groups.find(item => item.id === "all");
  if (group) setEditing(person.id, group.id, group.rows.length - 1, true);

  renderPeople();
  if (group) {
    requestAnimationFrame(() => focusActiveEditor(person.id, group.id));
  }
}

function renderIdleBar(people) {
  const bar = document.createElement("div");
  bar.className = "idle-bar";

  const label = document.createElement("span");
  label.className = "idle-label";
  label.textContent = "Chưa chi:";
  bar.appendChild(label);

  people.forEach(person => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "idle-chip";
    chip.textContent = pname(person.id);
    chip.title = `Thêm khoản chi cho ${pname(person.id)}`;
    chip.style.setProperty("--c", person.color);
    chip.addEventListener("click", () => openPersonCard(person));
    bar.appendChild(chip);
  });

  return bar;
}

// Thứ tự hiển thị trong thẻ: chia chung -> chia nhóm (đông người trước) -> ứng tiền riêng.
// Các nhóm cùng thứ hạng giữ nguyên thứ tự cũ.
function displayRank(group) {
  if (group.kind === "all") return 0;
  if (group.kind === "custom") return 1;
  return 2;
}

function compareGroups(a, b) {
  return displayRank(a) - displayRank(b) ||
    (a.kind === "custom" ? b.members.length - a.members.length : 0);
}

function renderPeople() {
  const bill = activeBill();
  const grid = document.getElementById("peopleGrid");
  grid.innerHTML = "";

  // Dọn nhóm "chia nhóm" trống (đã hủy / chưa nhập gì)
  bill.people.forEach(person => {
    const entry = bill.data[person.id];
    entry.groups = entry.groups.filter(
      group => group.kind !== "custom" || isGroupShown(person.id, group),
    );
  });

  // Chỉ người đã có khoản chi (hoặc vừa được mở) mới có thẻ riêng
  const withCard = [];
  const idle = [];

  bill.people.forEach(person => {
    if (personHasCard(bill, person)) {
      ui.openPeople.add(person.id);
      withCard.push(person);
    } else {
      idle.push(person);
    }
  });

  if (idle.length) grid.appendChild(renderIdleBar(idle));

  const columns = [];

  withCard.forEach(person => {
    const entry = bill.data[person.id];

    const column = document.createElement("div");
    column.className = "person-column";
    column.style.setProperty("--pc", person.color);

    const panel = cloneTemplate("personTemplate");
    panel.querySelector(".person-title").textContent = `Chi của ${pname(person.id)}`;

    const active = entry.groups
      .filter(group => isGroupShown(person.id, group))
      .sort(compareGroups);
    const inactiveFixed = entry.groups.filter(
      group => group.kind !== "custom" && !active.includes(group),
    );

    const activeContainer = panel.querySelector(".active-groups");
    active.forEach(group => {
      activeContainer.appendChild(renderGroup(bill, person, group));
    });

    column.appendChild(panel);

    const options = buildTrayOptions(bill, inactiveFixed);
    let tray = null;
    if (options.length) {
      tray = createTypeTray(bill, person, options);
      column.appendChild(tray);
    }

    columns.push({ panel, tray });
    grid.appendChild(column);
  });

  alignTypeTrays(columns);
}

function buildTrayOptions(bill, inactiveFixed) {
  const fixed = inactiveFixed.map(group => ({
    label: groupTitle(bill, group),
    group,
  }));
  const options = [];

  const allOption = fixed.find(option => option.group.kind === "all");
  if (allOption) options.push(allOption);

  if (bill.people.length >= 3) {
    options.push({ label: "Chia nhóm (chọn người)", create: true });
  }

  const advances = fixed.filter(option => option.group.kind === "advance");
  if (advances.length > 3) {
    options.push({ label: "Ứng tiền cho…", submenu: advances });
  } else {
    options.push(...advances);
  }

  return options;
}

function fillTypeMenu(menu, bill, person, items, options, isSub) {
  menu.innerHTML = "";

  if (isSub) {
    const back = document.createElement("button");
    back.type = "button";
    back.className = "type-option type-back";
    back.textContent = "‹ Quay lại";
    back.addEventListener("click", event => {
      event.stopPropagation();
      fillTypeMenu(menu, bill, person, options, options, false);
    });
    menu.appendChild(back);
  }

  items.forEach(option => {
    menu.appendChild(createTypeOption(bill, person, option, menu, options));
  });
}

function createTypeTray(bill, person, options) {
  const tray = document.createElement("div");
  tray.className = "type-tray type-adder-wrap";

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "type-tray-toggle";
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("aria-label", "Thêm khoản");
  toggle.innerHTML = '<span class="type-tray-more" aria-hidden="true">...</span>';

  const menu = document.createElement("div");
  menu.className = "type-menu";
  menu.hidden = true;

  toggle.addEventListener("click", event => {
    event.stopPropagation();
    closeOtherTypeMenus(menu);

    const opening = menu.hidden;
    if (opening) fillTypeMenu(menu, bill, person, options, options, false);

    menu.hidden = !opening;
    toggle.setAttribute("aria-expanded", String(opening));

    if (opening) {
      requestAnimationFrame(() => menu.scrollIntoView({ block: "nearest" }));
    }
  });

  tray.append(toggle, menu);
  return tray;
}

function createTypeOption(bill, person, option, menu, options) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "type-option";
  button.textContent = option.label;
  button.title = option.label;

  if (option.submenu) {
    button.addEventListener("click", event => {
      event.stopPropagation();
      fillTypeMenu(menu, bill, person, option.submenu, options, true);
      requestAnimationFrame(() => menu.scrollIntoView({ block: "nearest" }));
    });
    return button;
  }

  button.addEventListener("click", event => {
    event.stopPropagation();

    let group = option.group;

    if (option.create) {
      group = makeGroup(
        `c-${uid()}`,
        "custom",
        null,
        bill.people.map(item => item.id),
      );
      bill.data[person.id].groups.push(group);
      ui.openMembers.add(`${person.id}|${group.id}`);
    }

    setEditing(person.id, group.id, group.rows.length - 1, true);
    renderPeople();
    requestAnimationFrame(() => focusActiveEditor(person.id, group.id));
  });

  return button;
}

// Căn các khay "..." thẳng hàng theo từng hàng (3 người / hàng)
function alignTypeTrays(columns) {
  requestAnimationFrame(() => {
    for (let start = 0; start < columns.length; start += 3) {
      const chunk = columns.slice(start, start + 3);
      const maxHeight = Math.max(...chunk.map(({ panel }) => panel.offsetHeight));

      chunk.forEach(({ panel, tray }) => {
        if (!tray) return;
        const gap = 7;
        tray.style.marginTop = `${Math.max(
          gap,
          maxHeight - panel.offsetHeight + gap,
        )}px`;
      });
    }
  });
}

// -----------------------------------------------------------------------------
// Group rendering
// -----------------------------------------------------------------------------

function renderGroup(bill, person, group) {
  const node = cloneTemplate("groupTemplate");
  node.dataset.person = person.id;
  node.dataset.group = group.id;

  refreshGroupHead(bill, node, group);
  renderMembers(bill, node, person, group);

  const rowsContainer = node.querySelector(".expense-rows");
  renderRowsInto(rowsContainer, person.id, group, node);

  node.querySelector(".group-add-btn").addEventListener("click", () => {
    setEditing(person.id, group.id, group.rows.length - 1, true);
    renderRowsInto(rowsContainer, person.id, group, node);
  });

  return node;
}

function refreshGroupHead(bill, groupNode, group) {
  groupNode.querySelector(".group-title").textContent = groupTitle(bill, group);
  renderGroupSummary(bill, groupNode, group);
}

function renderGroupSummary(bill, groupNode, group) {
  const total = groupTotal(group);
  const share = groupShare(bill, group);

  groupNode.querySelector(".summary-total").textContent = formatMoney(total);

  const label = groupNode.querySelector(".summary-share-label");
  const value = groupNode.querySelector(".summary-share");

  if (group.kind === "advance") {
    label.textContent = `${pname(group.target)} trả`;
    value.textContent = formatMoney(total);
    return;
  }

  label.textContent = "Mỗi người";
  value.textContent = formatMoney(share);
}

// Chip chọn người cho nhóm "chia nhóm" (người trả luôn nằm trong nhóm)
function renderMembers(bill, groupNode, person, group) {
  const wrap = groupNode.querySelector(".group-members");

  if (group.kind !== "custom") {
    wrap.remove();
    return;
  }

  const key = `${person.id}|${group.id}`;
  const open = ui.openMembers.has(key);
  wrap.innerHTML = "";

  const rerender = () => renderMembers(bill, groupNode, person, group);

  const openEditor = () => {
    ui.openMembers.add(key);
    rerender();
  };

  const closeEditor = () => {
    ui.openMembers.delete(key);
    rerender();
  };

  const changed = () => {
    saveState();
    refreshGroupHead(bill, groupNode, group);
    rerender();
    renderResult();
  };

  const makeChip = (text, member) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "member-chip";
    chip.textContent = text;

    if (member) {
      chip.style.setProperty("--c", member.color);
      chip.classList.add("on");
    } else {
      chip.classList.add("neutral");
    }

    return chip;
  };

  // ---- Chế độ gọn: chỉ hiện người đã chọn ----
  if (!open) {
    const chosen = bill.people.filter(member => group.members.includes(member.id));

    if (chosen.length === bill.people.length) {
      wrap.appendChild(makeChip(`Tất cả ${chosen.length} người`, null));
    } else if (chosen.length > 5) {
      chosen.slice(0, 4).forEach(member => {
        wrap.appendChild(makeChip(pname(member.id), member));
      });
      wrap.appendChild(makeChip(`+${chosen.length - 4} người`, null));
    } else {
      chosen.forEach(member => {
        wrap.appendChild(makeChip(pname(member.id), member));
      });
    }

    wrap.querySelectorAll(".member-chip").forEach(chip => {
      chip.addEventListener("click", openEditor);
    });

    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "member-edit";
    edit.textContent = "✎";
    edit.title = "Sửa người tham gia";
    edit.setAttribute("aria-label", "Sửa người tham gia");
    edit.addEventListener("click", openEditor);
    wrap.appendChild(edit);
    return;
  }

  // ---- Chế độ sửa: hiện tất cả mọi người ----
  bill.people.forEach(member => {
    const isPayer = member.id === person.id;
    const isOn = group.members.includes(member.id);
    const chip = makeChip(pname(member.id), member);

    chip.classList.toggle("on", isOn);
    chip.classList.toggle("locked", isPayer);
    chip.setAttribute("aria-pressed", String(isOn));

    chip.addEventListener("click", () => {
      if (isPayer) return;

      if (isOn) {
        if (group.members.length <= 2) return; // cần tối thiểu 2 người
        group.members = group.members.filter(id => id !== member.id);
      } else {
        group.members = bill.people
          .map(item => item.id)
          .filter(id => id === member.id || group.members.includes(id));
      }

      changed();
    });

    wrap.appendChild(chip);
  });

  const tools = document.createElement("span");
  tools.className = "member-tools";

  const makeTool = (text, className, handler) => {
    const tool = document.createElement("button");
    tool.type = "button";
    tool.className = className;
    tool.textContent = text;
    tool.addEventListener("click", handler);
    return tool;
  };

  if (bill.people.length >= 5) {
    tools.append(
      makeTool("Tất cả", "member-tool", () => {
        group.members = bill.people.map(item => item.id);
        changed();
      }),
      makeTool("Bỏ hết", "member-tool", () => {
        const other = bill.people.find(item => item.id !== person.id);
        group.members = bill.people
          .map(item => item.id)
          .filter(id => id === person.id || id === other.id);
        changed();
      }),
    );
  }

  tools.append(makeTool("Xong", "member-tool member-done", closeEditor));
  wrap.appendChild(tools);
}

// -----------------------------------------------------------------------------
// Expense rows
// -----------------------------------------------------------------------------

function renderRowsInto(container, pid, group, groupNode) {
  container.innerHTML = "";

  const visibleRows = group.rows
    .map((row, index) => ({ row, index }))
    .filter(
      ({ index }) =>
        index < group.rows.length - 1 || isEditing(pid, group.id, index),
    );

  visibleRows.forEach(({ index }) => {
    const rowNode = isEditing(pid, group.id, index)
      ? renderEditorRow(pid, group, index, groupNode)
      : renderDisplayRow(pid, group, index, groupNode);

    container.appendChild(rowNode);
  });
}

function renderDisplayRow(pid, group, index, groupNode) {
  const row = group.rows[index];
  const element = document.createElement("div");

  element.className = "expense-row-display";
  element.tabIndex = 0;
  element.innerHTML = `
    <button class="row-delete" type="button" aria-label="Xóa khoản">×</button>
    <span class="expense-name">${escapeHtml(row.name || "Không tên")}</span>
    <span class="expense-price">${formatMoney(parseMoney(row.price))}</span>
  `;

  const startEdit = () => {
    setEditing(pid, group.id, index, false);
    renderRowsInto(groupNode.querySelector(".expense-rows"), pid, group, groupNode);
  };

  element.addEventListener("click", event => {
    if (event.target.closest(".row-delete")) return;
    startEdit();
  });

  element.addEventListener("keydown", event => {
    if (event.key === "Enter") startEdit();
  });

  element.querySelector(".row-delete").addEventListener("click", event => {
    event.stopPropagation();

    group.rows.splice(index, 1);
    normalizeRows(group);
    clearEditing();
    saveState();
    renderApp();
  });

  return element;
}

function renderEditorRow(pid, group, index, groupNode) {
  const bill = activeBill();
  const row = group.rows[index] || emptyRow();
  const original = { ...row };
  const isNew = ui.editing?.isNew;
  const element = document.createElement("div");

  element.className = "expense-row-editor";
  element.innerHTML = `
    <div class="editor-actions">
      <button class="editor-cancel" type="button" title="Hủy">×</button>
      <button class="editor-save" type="button" title="Lưu">✓</button>
    </div>
    <input class="name-input" type="text" autocomplete="off" placeholder="Tên khoản" value="${escapeHtml(row.name)}">
    <input class="price-input" type="text" inputmode="numeric" autocomplete="off" placeholder="0" value="${escapeHtml(formatInput(row.price))}">
  `;

  const nameInput = element.querySelector(".name-input");
  const priceInput = element.querySelector(".price-input");

  const syncDraft = () => {
    group.rows[index].name = nameInput.value;
    group.rows[index].price = priceInput.value;

    renderGroupSummary(bill, groupNode, group);
    renderResult();
  };

  const commit = () => {
    syncDraft();
    normalizeRows(group);
    clearEditing();
    saveState();
    renderApp();
  };

  const cancel = () => {
    group.rows[index] = isNew ? emptyRow() : original;
    normalizeRows(group);
    clearEditing();
    renderApp();
  };

  nameInput.addEventListener("input", syncDraft);
  priceInput.addEventListener("input", syncDraft);

  [nameInput, priceInput].forEach(input => {
    input.addEventListener("keydown", event => {
      if (event.key === "Enter") commit();
      if (event.key === "Escape") cancel();
    });
  });

  element.querySelector(".editor-save").addEventListener("click", commit);
  element.querySelector(".editor-cancel").addEventListener("click", cancel);

  requestAnimationFrame(() => {
    nameInput.focus();
    const length = nameInput.value.length;
    nameInput.setSelectionRange(length, length);
  });

  return element;
}

function focusActiveEditor(pid, groupId) {
  const groupNode = document.querySelector(
    `.expense-group[data-person="${CSS.escape(pid)}"][data-group="${CSS.escape(groupId)}"]`,
  );

  groupNode?.querySelector(".name-input")?.focus();
}


function netDetailHtml(data, debtorId, receiverId) {
  const pieces = data.paths.get(`${debtorId}|${receiverId}`) || [];

  const lines = pieces
    .map(piece => {
      const chain = piece.path
        .map(id => `<span style="color:${pcolor(id)}">${escapeHtml(pname(id))}</span>`)
        .join(" → ");
      const hint = piece.path.length > 2 ? " title=\"Rút gọn qua người ở giữa\"" : "";

      return `
        <div class="detail-line"${hint}>
          <span>${chain}</span>
          <span class="amount">${formatMoney(piece.amount)}</span>
        </div>
      `;
    })
    .join("");

  return `
    <div class="detail-person">Đường nợ</div>
    ${lines}
    <div class="detail-total-row">
      <span>Chuyển</span>
      <strong>${formatMoney(data.net[debtorId][receiverId])}</strong>
    </div>
  `;
}

// -----------------------------------------------------------------------------
// Result list (danh sách "A trả B")
// -----------------------------------------------------------------------------

function collapseGroups(items) {
  const totalsByGroup = new Map();

  items.forEach(item => {
    totalsByGroup.set(
      item.groupTitle,
      (totalsByGroup.get(item.groupTitle) || 0) + item.amount,
    );
  });

  return [...totalsByGroup.entries()]
    .map(([title, amount]) => ({ title, amount }))
    .filter(item => item.amount > 0.000001);
}

function detailLines(items, sign) {
  return items
    .map(
      item => `
        <div class="detail-line">
          <span>${escapeHtml(item.title)}</span>
          <span class="amount">${sign}${formatMoney(item.amount)}</span>
        </div>
      `,
    )
    .join("");
}

function detailHtml(data, debtorId, receiverId) {
  const plusItems = collapseGroups(data.raw.grouped[debtorId][receiverId]);
  const minusItems = collapseGroups(data.raw.grouped[receiverId][debtorId]);
  const total = data.net[debtorId][receiverId];

  return `
    <div class="detail-person" style="color:${pcolor(receiverId)}">${escapeHtml(pname(receiverId))}</div>
    ${detailLines(plusItems, "+")}

    ${
      minusItems.length
        ? `
          <div class="detail-person" style="color:${pcolor(debtorId)}">${escapeHtml(pname(debtorId))}</div>
          ${detailLines(minusItems, "−")}
        `
        : ""
    }

    <div class="detail-total-row">
      <span>Còn phải trả</span>
      <strong>${formatMoney(total)}</strong>
    </div>
  `;
}

// Đang "mở tất cả" mà bấm vào một dòng: chuyển sang trạng thái mở từng phần
function leaveExpandAll(ctx) {
  if (!ui.expandedAll) return;

  ui.expandedAll = false;
  ui.expanded = new Set(ctx.validKeys);
  ui.openDebtors = new Set(ctx.debtorIds);
}

// style: "full" = "A trả B" | "to" = "trả B" | "from" = "A trả"
function buildPairItem(ctx, debtor, receiver, style) {
  const key = `${debtor}|${receiver}`;
  const isOpen = ui.expandedAll || ui.expanded.has(key);
  const amount = ctx.data.net[debtor][receiver];

  const debtorHtml = pnHtml(debtor);
  const receiverHtml = pnHtml(receiver);
  const verbHtml = '<span class="result-verb">trả</span>';

  let namesHtml = `${debtorHtml} ${verbHtml} ${receiverHtml}`;
  if (style === "to") namesHtml = `${verbHtml} ${receiverHtml}`;
  if (style === "from") namesHtml = `${debtorHtml} ${verbHtml}`;

  const item = document.createElement("div");
  item.className = "result-item";

  const button = document.createElement("button");
  button.type = "button";
  button.className = "result-row";
  button.setAttribute("aria-expanded", String(isOpen));
  button.innerHTML = `
    <span class="result-names">${namesHtml}</span>
    <span class="result-amount" style="color:${pcolor(receiver)}">${formatMoney(amount)}</span>
  `;

  button.addEventListener("click", () => {
    leaveExpandAll(ctx);

    toggleSet(ui.expanded, key);
    renderResult();
  });

  item.appendChild(button);

  if (isOpen) {
    const detail = document.createElement("div");
    detail.className = "result-detail";
    detail.innerHTML = ctx.detail(ctx.data, debtor, receiver);
    item.appendChild(detail);
  }

  return item;
}

function renderResultFilter(bill) {
  const wrap = document.createElement("label");
  wrap.className = "result-filter";

  const text = document.createElement("span");
  text.textContent = "Xem:";

  const select = document.createElement("select");
  select.setAttribute("aria-label", "Lọc kết quả theo người");
  select.appendChild(new Option("Tất cả", ""));
  bill.people.forEach(person => {
    select.appendChild(new Option(pname(person.id), person.id));
  });
  select.value = ui.filterPerson || "";

  select.addEventListener("change", () => {
    ui.filterPerson = select.value || null;
    renderResult();
  });

  wrap.append(text, select);
  return wrap;
}

// Gom theo người trả: mỗi người một dòng, bấm để xổ ra các cặp "trả B"
function renderGroupedResult(list, ctx, pairs) {
  ctx.debtorIds.forEach(debtorId => {
    const mine = pairs.filter(pair => pair.debtor === debtorId);
    const sum = mine.reduce(
      (total, pair) => total + ctx.data.net[debtorId][pair.receiver],
      0,
    );
    const isOpen = ui.expandedAll || ui.openDebtors.has(debtorId);

    const group = document.createElement("div");
    group.className = "result-group";

    const head = document.createElement("button");
    head.type = "button";
    head.className = "result-group-head";
    head.setAttribute("aria-expanded", String(isOpen));
    head.innerHTML = `
      <span class="result-caret" aria-hidden="true">▸</span>
      <span class="result-names">
        ${pnHtml(debtorId)}
        <span class="result-verb">trả ${mine.length} người</span>
      </span>
      <span class="result-amount">${formatMoney(sum)}</span>
    `;

    head.addEventListener("click", () => {
      leaveExpandAll(ctx);

      toggleSet(ui.openDebtors, debtorId);
      renderResult();
    });

    group.appendChild(head);

    if (isOpen) {
      const body = document.createElement("div");
      body.className = "result-group-body";
      mine.forEach(pair => {
        body.appendChild(buildPairItem(ctx, pair.debtor, pair.receiver, "to"));
      });
      group.appendChild(body);
    }

    list.appendChild(group);
  });
}

// Lọc theo một người: "phải trả" và "được nhận"
function renderFilteredResult(list, ctx, pairs, pid) {
  const owes = pairs.filter(pair => pair.debtor === pid);
  const owed = pairs.filter(pair => pair.receiver === pid);
  const nameHtml = `<span style="color:${pcolor(pid)}">${escapeHtml(pname(pid))}</span>`;

  const addSection = (titleHtml, items, style) => {
    const total = items.reduce(
      (sum, pair) => sum + ctx.data.net[pair.debtor][pair.receiver],
      0,
    );

    const section = document.createElement("div");
    section.className = "result-section";

    const head = document.createElement("div");
    head.className = "result-section-head";
    head.innerHTML = `<span>${titleHtml}</span><span class="result-amount">${formatMoney(total)}</span>`;
    section.appendChild(head);

    if (!items.length) {
      const empty = document.createElement("div");
      empty.className = "result-section-empty";
      empty.textContent = "Không có khoản nào.";
      section.appendChild(empty);
    } else {
      items.forEach(pair => {
        section.appendChild(buildPairItem(ctx, pair.debtor, pair.receiver, style));
      });
    }

    list.appendChild(section);
  };

  addSection(`${nameHtml} phải trả`, owes, "to");
  addSection(`${nameHtml} được nhận`, owed, "from");
}

function renderResult() {
  const bill = activeBill();
  const isNet = bill.mode === "net";
  const data = isNet ? buildSettledData(bill) : buildNetDebtData(bill);
  const list = document.getElementById("resultList");

  document.querySelectorAll(".mode-btn").forEach(button => {
    button.setAttribute("aria-pressed", String(button.dataset.mode === bill.mode));
  });

  document
    .getElementById("resultTitleBtn")
    .setAttribute("aria-expanded", String(ui.expandedAll));

  list.innerHTML = "";

  const pairs = [];
  bill.people.forEach(debtor => {
    bill.people.forEach(receiver => {
      if (debtor.id === receiver.id) return;
      if (data.net[debtor.id][receiver.id] <= 0) return;
      pairs.push({ debtor: debtor.id, receiver: receiver.id });
    });
  });

  // Bỏ các mục đã mở mà không còn tồn tại
  const validKeys = new Set(pairs.map(pair => `${pair.debtor}|${pair.receiver}`));
  const debtorIds = [...new Set(pairs.map(pair => pair.debtor))];
  ui.expanded = new Set([...ui.expanded].filter(key => validKeys.has(key)));
  ui.openDebtors = new Set([...ui.openDebtors].filter(id => debtorIds.includes(id)));

  // Từ 4 người trở lên: có bộ lọc và gom theo người trả (cả Trả riêng lẫn Trả gộp).
  const showFilter = bill.people.length > 3;
  if (!showFilter || !bill.people.some(person => person.id === ui.filterPerson)) {
    ui.filterPerson = null;
  }

  const ctx = {
    data,
    validKeys,
    debtorIds,
    detail: isNet ? netDetailHtml : detailHtml,
  };

  if (showFilter) list.appendChild(renderResultFilter(bill));

  if (!pairs.length) {
    const empty = document.createElement("div");
    empty.className = "result-empty";
    empty.textContent = "Chưa có khoản thanh toán.";
    list.appendChild(empty);
    return;
  }

  if (ui.filterPerson) {
    renderFilteredResult(list, ctx, pairs, ui.filterPerson);
  } else if (showFilter) {
    renderGroupedResult(list, ctx, pairs);
  } else {
    pairs.forEach(({ debtor, receiver }) => {
      list.appendChild(buildPairItem(ctx, debtor, receiver, "full"));
    });
  }
}

// -----------------------------------------------------------------------------
// Thông báo, clipboard, hộp "Chia sẻ"
// -----------------------------------------------------------------------------

let toastTimer = null;

function toast(message, ms = 3200) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, ms);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.appendChild(area);
    area.select();

    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (copyError) {
      ok = false;
    }

    area.remove();
    return ok;
  }
}

// ---- Hộp "Chia sẻ" ----
function setShareOpen(open) {
  document.getElementById("sharePopover").hidden = !open;
  document.getElementById("shareBtn").setAttribute("aria-expanded", String(open));
  if (open) renderSharePopover();
}

function shareElement(tag, className, text) {
  const el = document.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function renderSharePopover() {
  const popover = document.getElementById("sharePopover");
  const bill = activeBill();
  popover.innerHTML = "";

  popover.appendChild(shareElement("div", "pop-title", "Chia sẻ hóa đơn"));

  if (!bill.shared) {
    popover.appendChild(
      shareElement(
        "p",
        "share-text",
        "Bật chia sẻ để tạo link. Ai có link đều xem và sửa được hóa đơn này.",
      ),
    );

    const enable = shareElement("button", "share-btn primary", "Bật chia sẻ");
    enable.type = "button";
    enable.addEventListener("click", async () => {
      enable.disabled = true;
      await enableShare();
      enable.disabled = false;
    });
    popover.appendChild(enable);
  } else {
    popover.appendChild(
      shareElement(
        "p",
        "share-text",
        bill.owner
          ? "Đang chia sẻ. Ai có link đều xem và sửa được, mọi người thấy thay đổi của nhau."
          : "Hóa đơn do người khác chia sẻ. Mọi người cùng xem và sửa.",
      ),
    );

    const row = shareElement("div", "share-row");
    const input = shareElement("input", "share-input");
    input.type = "text";
    input.readOnly = true;
    input.value = shareLink(bill.id);
    input.setAttribute("aria-label", "Link chia sẻ");
    input.addEventListener("focus", () => input.select());

    const copy = shareElement("button", "share-btn", "Sao chép");
    copy.type = "button";
    copy.addEventListener("click", async () => {
      toast((await copyText(input.value)) ? "Đã sao chép link." : "Không sao chép được, hãy chép tay.");
    });

    row.append(input, copy);
    popover.appendChild(row);
    popover.appendChild(shareElement("p", "share-text", `Mã: ${bill.id}`));

    if (bill.owner) {
      const stop = shareElement("button", "share-btn danger", "Ngừng chia sẻ");
      stop.type = "button";
      stop.addEventListener("click", stopShare);
      popover.appendChild(stop);
    }
  }

  popover.appendChild(shareElement("div", "share-divider"));
  popover.appendChild(shareElement("p", "share-text", "Có mã hoặc link từ người khác? Dán vào đây để thêm hóa đơn."));

  const joinRow = shareElement("div", "share-row");
  const joinInput = shareElement("input", "share-input");
  joinInput.type = "text";
  joinInput.placeholder = "Dán mã hoặc link";
  joinInput.autocomplete = "off";
  joinInput.setAttribute("aria-label", "Mã hoặc link hóa đơn");

  const join = shareElement("button", "share-btn", "Thêm");
  join.type = "button";

  const submit = async () => {
    const code = parseShareCode(joinInput.value);
    if (!code) {
      toast("Mã hoặc link không hợp lệ.");
      return;
    }

    if (await joinBill(code)) setShareOpen(false);
  };

  join.addEventListener("click", submit);
  joinInput.addEventListener("keydown", event => {
    if (event.key === "Enter") submit();
  });

  joinRow.append(joinInput, join);
  popover.appendChild(joinRow);
}

// -----------------------------------------------------------------------------
// Actions & global events
// -----------------------------------------------------------------------------

function resetAll() {
  const bill = activeBill();
  const hasData = bill.people.some(person =>
    bill.data[person.id].groups.some(isGroupActive),
  );

  const warning = bill.shared
    ? "Hóa đơn đang chia sẻ: xóa khoản chi sẽ xóa với tất cả mọi người. Tiếp tục? (Danh sách người được giữ lại)"
    : "Xóa toàn bộ khoản chi của hóa đơn này? (Danh sách người được giữ lại)";

  if (hasData && !confirm(warning)) {
    return;
  }

  bill.data = {};
  ensureGroups(bill);
  resetViewState();
  saveState();
  renderApp();
}

function toggleAllDetails() {
  ui.expandedAll = !ui.expandedAll;
  ui.expanded = new Set();
  renderResult();
}

function handleDocumentClick(event) {
  const path = event.composedPath();

  document.querySelectorAll(".type-menu").forEach(menu => {
    const wrap = menu.closest(".type-adder-wrap");
    if (!wrap || !path.includes(wrap)) closeTypeMenu(menu);
  });

  const popoverWrap = document.querySelector(".people-popover-wrap");
  if (popoverWrap && !path.includes(popoverWrap)) {
    const popover = document.getElementById("peoplePopover");
    if (!popover.hidden) setPeopleOpen(false);
  }

  const shareWrap = document.querySelector(".share-popover-wrap");
  if (shareWrap && !path.includes(shareWrap) && !document.getElementById("sharePopover").hidden) {
    setShareOpen(false);
  }
}

function setMode(mode) {
  const bill = activeBill();
  if (bill.mode === mode) return;

  bill.mode = mode;
  resetResultState();
  saveState();
  renderResult();
}

function bindGlobalEvents() {
  document.querySelectorAll(".mode-btn").forEach(button => {
    button.addEventListener("click", () => setMode(button.dataset.mode));
  });
  document.getElementById("resetBtn").addEventListener("click", resetAll);
  document.getElementById("resultTitleBtn").addEventListener("click", toggleAllDetails);
  document.getElementById("billSelect").addEventListener("change", event => {
    switchBill(event.target.value);
  });
  document.getElementById("billNewBtn").addEventListener("click", newBill);
  document.getElementById("billRenameBtn").addEventListener("click", renameBill);
  document.getElementById("billDeleteBtn").addEventListener("click", deleteBill);
  document.getElementById("peopleBtn").addEventListener("click", () => {
    setPeopleOpen(document.getElementById("peoplePopover").hidden);
  });
  document.getElementById("shareBtn").addEventListener("click", () => {
    setShareOpen(document.getElementById("sharePopover").hidden);
  });
  document.addEventListener("click", handleDocumentClick);
}

// -----------------------------------------------------------------------------
// Ghi chú tự do (theo từng hóa đơn)
// -----------------------------------------------------------------------------

function autoResizeNote(notePad) {
  notePad.style.height = "auto";
  notePad.style.height = `${notePad.scrollHeight}px`;
}

function loadNote() {
  const notePad = document.getElementById("notePad");
  if (!notePad) return;

  notePad.value = activeBill().note || "";
  autoResizeNote(notePad);
}

function bindNotePad() {
  const notePad = document.getElementById("notePad");
  if (!notePad) return;

  notePad.addEventListener("input", () => {
    autoResizeNote(notePad);
    activeBill().note = notePad.value;
    saveState();
  });
}


// -----------------------------------------------------------------------------
// Nối giao diện này với lớp dữ liệu (data.js)
// -----------------------------------------------------------------------------

function isTypingNow() {
  const active = document.activeElement;
  const tag = active?.tagName;
  const recentlyTyped = Date.now() - sync.typedAt < 2500;

  return Boolean(
    active?.closest?.(".expense-row-editor") ||
    ((tag === "INPUT" || tag === "TEXTAREA") && recentlyTyped),
  );
}

hooks.toast = toast;
hooks.copyText = copyText;
hooks.isTyping = isTypingNow;
hooks.billsChanged = renderHeader;
hooks.openBill = switchBill;
hooks.shareChanged = () => {
  if (!document.getElementById("sharePopover").hidden) renderSharePopover();
};
hooks.remoteApplied = () => {
  renderAll();
  if (!document.getElementById("peoplePopover").hidden) renderPeoplePopover();
  if (!document.getElementById("sharePopover").hidden) renderSharePopover();
};

// -----------------------------------------------------------------------------
// App bootstrap
// -----------------------------------------------------------------------------

bindGlobalEvents();
bindNotePad();
if (!loadState()) initState();
renderAll();
startSync();
