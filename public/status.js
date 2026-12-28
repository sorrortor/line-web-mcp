(function () {
  var startBtn = document.getElementById("start-qr");
  var qrBox = document.getElementById("qr-box");
  var qrSvg = document.getElementById("qr-svg");
  var pinBox = document.getElementById("pin-box");
  var pinValue = document.getElementById("pin-value");
  var errorEl = document.getElementById("status-error");

  function request(method, url, callback) {
    var xhr = new XMLHttpRequest();
    xhr.open(method, url, true);
    xhr.withCredentials = true;
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      if (xhr.status === 401) {
        window.location.href = "/login";
        return;
      }
      var data = null;
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch (err) {
        data = null;
      }
      callback(xhr.status, data);
    };
    xhr.send(null);
  }

  function render(data) {
    document.getElementById("st-state").innerHTML = escapeHtml(data.state || "");
    document.getElementById("st-detail").innerHTML = escapeHtml(data.detail || "");
    document.getElementById("st-name").innerHTML = escapeHtml(data.displayName || "—");
    if (data.qrSvg) {
      qrBox.className = "qr-box";
      qrSvg.innerHTML = data.qrSvg;
    } else {
      qrBox.className = "qr-box hidden";
      qrSvg.innerHTML = "";
    }
    if (data.pin) {
      pinBox.className = "pin-box";
      pinValue.innerHTML = escapeHtml(data.pin);
    } else {
      pinBox.className = "pin-box hidden";
      pinValue.innerHTML = "";
    }
    if (data.lastError) {
      errorEl.className = "error";
      errorEl.innerHTML = escapeHtml(data.lastError);
    } else {
      errorEl.className = "error hidden";
      errorEl.innerHTML = "";
    }
    if (data.state === "ready" || data.state === "qr_pending" || data.state === "pin_pending") {
      startBtn.disabled = data.state === "qr_pending" || data.state === "pin_pending";
    } else {
      startBtn.disabled = false;
    }
  }

  function refresh() {
    request("GET", "/api/status", function (status, data) {
      if (status === 200 && data) render(data);
    });
  }

  startBtn.onclick = function () {
    startBtn.disabled = true;
    request("POST", "/api/line/login", function (status, data) {
      if (status === 200 && data) render(data);
      else startBtn.disabled = false;
    });
  };

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  refresh();
  window.setInterval(refresh, 3000);
})();
