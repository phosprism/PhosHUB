// PhosHUB の小さなスクリプト。画面はこれがなくても動く
(() => {
  // data-confirm のあるフォームは、送る前に確認する
  document.addEventListener("submit", (e) => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement)) return;
    const msg = form.dataset.confirm;
    if (msg && !window.confirm(msg)) {
      e.preventDefault();
      return;
    }
    // モーダルを閉じるだけのフォームは送信しないので、ボタンを止めない
    if (form.method === "dialog") return;
    // 二重送信を防ぐ
    for (const b of form.querySelectorAll("button[type=submit]")) b.disabled = true;
  });

  // data-autosubmit のある絞り込みは、選んだらすぐ反映する
  document.addEventListener("change", (e) => {
    const el = e.target;
    if (el instanceof HTMLSelectElement && el.form && el.form.hasAttribute("data-autosubmit")) el.form.requestSubmit();
  });

  // data-dialog のリンクは、その dialog をモーダルで開く。dialog が使えなければリンク先へ移る
  document.addEventListener("click", (e) => {
    const opener = e.target instanceof Element ? e.target.closest("[data-dialog]") : null;
    if (!opener) return;
    const dialog = document.getElementById(opener.getAttribute("data-dialog") || "");
    if (!(dialog instanceof HTMLDialogElement) || typeof dialog.showModal !== "function") return;
    e.preventDefault();
    dialog.showModal();
  });

  // モーダルの外側(背景)を押したら閉じる
  document.addEventListener("click", (e) => {
    if (e.target instanceof HTMLDialogElement && e.target.open) e.target.close();
  });

  // data-add-row のボタンは、data-template の行を複製して足す
  document.addEventListener("click", (e) => {
    const btn = e.target instanceof Element ? e.target.closest("[data-add-row]") : null;
    if (!btn) return;
    const list = document.getElementById(btn.getAttribute("data-add-row") || "");
    const tpl = list && list.querySelector("[data-template]");
    if (!list || !tpl) return;
    const row = tpl.cloneNode(true);
    row.removeAttribute("data-template");
    row.hidden = false;
    for (const input of row.querySelectorAll("input, select")) {
      if (input instanceof HTMLInputElement) input.value = "";
      if (input instanceof HTMLSelectElement) input.selectedIndex = 0;
      input.disabled = false;
    }
    list.appendChild(row);
  });
})();
