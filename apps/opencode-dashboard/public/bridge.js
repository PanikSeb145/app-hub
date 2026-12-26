// Desktop-Bruecke fuer das Opencode-Dashboard: stellt dieselbe
// window.AndroidApi-Schnittstelle bereit wie die Android-APK, damit
// dashboard.html unveraendert in der Tauri-WebView laeuft.
(function () {
  "use strict";

  var KEY = "opencode-dashboard-native-settings-v1";
  var DEFAULT = { url: "http://127.0.0.1:28894", password: "" };

  function core() {
    return window.__TAURI__ && window.__TAURI__.core ? window.__TAURI__.core : null;
  }

  function readSettings() {
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) {
        return raw;
      }
    } catch (e) {}
    return JSON.stringify(DEFAULT);
  }

  window.AndroidApi = {
    getSettings: function () {
      return readSettings();
    },
    saveSettings: function (url, password) {
      try {
        localStorage.setItem(KEY, JSON.stringify({ url: url || "", password: password || "" }));
      } catch (e) {}
    },
    httpGet: function (path, id) {
      var t = core();
      if (!t) {
        if (window.__onHttp) {
          window.__onHttp(id, JSON.stringify({ status: 0, body: "Keine Verbindung zur App." }));
        }
        return;
      }
      var settings = DEFAULT;
      try {
        settings = JSON.parse(readSettings()) || DEFAULT;
      } catch (e) {
        settings = DEFAULT;
      }
      t.invoke("http_get", {
        url: settings.url || DEFAULT.url,
        password: settings.password || "",
        path: path,
      })
        .then(function (raw) {
          if (window.__onHttp) {
            window.__onHttp(id, raw);
          }
        })
        .catch(function (err) {
          if (window.__onHttp) {
            window.__onHttp(id, JSON.stringify({ status: 0, body: String(err) }));
          }
        });
    },
  };
})();
