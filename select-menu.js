// Menu chọn kiểu "…" thay cho hộp chọn của hệ thống (chỉ bản điện thoại).
// Không sửa logic app: khi chọn, file này gán giá trị cho <select> gốc rồi bắn sự kiện
// "change" như người dùng tự chọn, nên ui-mobile.js xử lý y như cũ.
// Áp dụng cho: ô chọn hóa đơn (#billSelect) và ô "Xem:" ở bảng Tổng.
(function () {
  var HOSTS = ".hero-bill, .result-filter";
  var menu = null;
  var host = null;

  var CHECK =
    '<svg class="art ck" viewBox="0 0 48 48" aria-hidden="true"><path stroke-width="5" d="M10 25l9 9 19-20"/></svg>';

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  function close() {
    if (menu) menu.remove();
    menu = null;
    host = null;
  }

  function open(hostEl, select) {
    close();
    host = hostEl;

    menu = document.createElement("div");
    menu.className = "sel-menu";
    menu.setAttribute("role", "listbox");

    Array.prototype.forEach.call(select.options, function (opt) {
      var on = opt.value === select.value;
      var b = document.createElement("button");
      b.type = "button";
      b.className = "menu-item sel-item" + (on ? " on" : "");
      b.setAttribute("role", "option");
      b.setAttribute("aria-selected", String(on));
      b.innerHTML = "<span>" + esc(opt.textContent) + "</span>" + (on ? CHECK : "");
      b.addEventListener("click", function (e) {
        e.stopPropagation();
        var changed = select.value !== opt.value;
        close();
        if (changed) {
          select.value = opt.value;
          select.dispatchEvent(new Event("change", { bubbles: true }));
        }
      });
      menu.appendChild(b);
    });

    document.body.appendChild(menu);

    var r = select.getBoundingClientRect();
    menu.style.minWidth = Math.max(r.width, 200) + "px";
    var w = menu.offsetWidth;
    var left = Math.min(Math.max(12, r.left), window.innerWidth - w - 12);
    menu.style.left = left + window.scrollX + "px";
    menu.style.top = r.bottom + window.scrollY + 8 + "px";

    var cur = menu.querySelector(".on");
    if (cur) cur.scrollIntoView({ block: "nearest" });
  }

  document.addEventListener("click", function (e) {
    var h = e.target.closest(HOSTS);
    if (h && !e.target.closest(".more-wrap") && !e.target.closest(".sel-menu")) {
      var select = h.querySelector("select");
      if (select) {
        e.preventDefault();
        if (menu && host === h) close();
        else open(h, select);
        return;
      }
    }
    if (menu && !e.target.closest(".sel-menu")) close();
  });

  // Bàn phím: Enter / Space / mũi tên xuống trên ô chọn đang focus
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") return close();
    var s = e.target;
    if (s && s.tagName === "SELECT" && s.closest(HOSTS) &&
        (e.key === "Enter" || e.key === " " || e.key === "ArrowDown")) {
      e.preventDefault();
      open(s.closest(HOSTS), s);
    }
  });

  window.addEventListener("scroll", close, { passive: true });
  window.addEventListener("resize", close);
})();
