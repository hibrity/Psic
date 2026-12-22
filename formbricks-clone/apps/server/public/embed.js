/**
 * Formbricks Clone — widget de embed.
 *
 * Uso:
 *   <script src="https://SEU_HOST/embed.js" data-web="https://SEU_HOST" data-survey="PUBLIC_ID" defer></script>
 *
 * Injeta um botão flutuante no canto inferior direito; ao clicar, abre um modal
 * com o survey em iframe. Fecha ao concluir (evento postMessage do renderer).
 */
(function () {
  "use strict";
  var script = document.currentScript;
  if (!script) return;
  var webOrigin = script.getAttribute("data-web") || new URL(script.src).origin;
  var publicId = script.getAttribute("data-survey");
  if (!publicId) return;

  var btn = document.createElement("button");
  btn.setAttribute("aria-label", "Abrir survey");
  btn.innerHTML = "&#128172;";
  btn.style.cssText =
    "position:fixed;bottom:24px;right:24px;z-index:2147483000;width:56px;height:56px;border-radius:9999px;" +
    "border:0;background:#6366f1;color:#fff;font-size:24px;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.25);";

  var wrap = document.createElement("div");
  wrap.style.cssText =
    "position:fixed;inset:0;z-index:2147483001;display:none;align-items:flex-end;justify-content:flex-end;" +
    "background:rgba(15,23,42,.4);padding:24px;box-sizing:border-box;";
  wrap.innerHTML =
    '<div role="dialog" aria-label="Survey" style="width:100%;max-width:420px;height:min(640px,90vh);background:#fff;' +
    'border-radius:16px;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.3)">' +
    '<iframe style="width:100%;height:100%;border:0" title="Survey"></iframe></div>';
  var iframe = wrap.querySelector("iframe");

  function open() {
    iframe.src = webOrigin + "/s/" + publicId + "?embed=1";
    wrap.style.display = "flex";
    btn.style.display = "none";
  }
  function close() {
    wrap.style.display = "none";
    iframe.src = "about:blank";
    btn.style.display = "";
  }

  btn.addEventListener("click", open);
  wrap.addEventListener("click", function (e) { if (e.target === wrap) close(); });
  window.addEventListener("message", function (e) {
    if (e.origin !== webOrigin) return;
    if (e.data === "formbricks-clone:close") close();
  });

  document.body.appendChild(btn);
  document.body.appendChild(wrap);
})();
