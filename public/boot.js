// Says something when the interface cannot load, instead of leaving an empty window. A script of
// its own, in old syntax, because the interface is one file that an old web view cannot read.
(function () {
  function show(detail) {
    var root = document.getElementById("root");
    if (!root || root.firstChild) return;
    var box = document.createElement("div");
    box.setAttribute("role", "alert");
    box.style.cssText =
      "padding:64px 32px;max-width:640px;font:14px/1.6 system-ui,sans-serif;color:#e8e6e3;white-space:pre-wrap";
    box.textContent =
      "Sangi could not show its window.\n\n" +
      (/Mac/.test(navigator.platform)
        ? "Sangi needs macOS 13.3 or newer. Update macOS in System Settings, then open Sangi again."
        : "Install the updates of your system, then open Sangi again.") +
      "\nIf that does not help, download the latest version of Sangi and install it again." +
      (detail ? "\n\nDetails: " + detail : "");
    // React and the message of a failed start both replace it
    root.appendChild(box);
  }
  window.addEventListener(
    "error",
    function (event) {
      var target = event.target;
      if (target && target !== window) {
        if (target.tagName === "SCRIPT") show("a file of Sangi is missing");
      } else {
        show(event.message);
      }
    },
    true
  );
  window.addEventListener("unhandledrejection", function (event) {
    show(String(event.reason));
  });
})();
