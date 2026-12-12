// Chọn giao diện theo thiết bị: máy tính → index.html, điện thoại → mobile.html.
// Chạy ngay trong <head> (trước khi vẽ) nên không bị nháy. Chỉ kiểm tra lúc mở trang.
//
// Đổi cách nhận biết điện thoại: sửa MOBILE_MAX_WIDTH bên dưới.
// Thử giao diện thủ công (ví dụ xem bản điện thoại ngay trên máy tính):
//   thêm ?view=mobile hoặc ?view=desktop vào địa chỉ — máy sẽ nhớ lựa chọn đó;
//   thêm ?view=auto để quay lại tự nhận biết.
(function () {
  var MOBILE_MAX_WIDTH = 700; // ≤ số này (px) coi là điện thoại — khớp mốc cũ trong CSS
  var KEY = "bills-view";
  var page = document.currentScript.getAttribute("data-page"); // "desktop" | "mobile"

  var want = null;
  var search = location.search;

  try {
    var m = /[?&]view=(mobile|desktop|auto)(?=&|$)/.exec(search);
    if (m) {
      if (m[1] === "auto") localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, m[1]);
      // bỏ tham số view khỏi địa chỉ để link chia sẻ/đánh dấu trang không mang theo
      search = search.replace(/([?&])view=[^&]*&?/, "$1").replace(/[?&]$/, "");
    }
    want = localStorage.getItem(KEY);
  } catch (e) {}

  if (want !== "mobile" && want !== "desktop") {
    var isPhone = window.matchMedia
      ? window.matchMedia("(max-width: " + MOBILE_MAX_WIDTH + "px)").matches
      : false;
    want = isPhone ? "mobile" : "desktop";
  }

  if (want === page) {
    if (search !== location.search) history.replaceState(null, "", location.pathname + search + location.hash);
    return;
  }

  var dir = location.pathname.replace(/[^\/]*$/, "");
  location.replace(dir + (want === "mobile" ? "mobile.html" : "index.html") + search + location.hash);
})();
