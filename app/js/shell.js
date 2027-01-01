"use strict";
/* ==================================================================
   APP SHELL — the top bar's drop-down menus (Optimize, "···") and the
   plan toolbar's View menu, plus the score card's Weights toggle.
   A menu button carries data-menu="<menu id>"; its menu is a sibling
   .pop-menu inside the same .menu-wrap. Picking a menu item closes the
   menu; toggles and editable fields inside a menu keep it open.
   Escape or a click outside closes any open menu.
   ================================================================== */
function _shellCloseMenus(except){
  document.querySelectorAll(".pop-menu").forEach(m => {
    if(m === except || m.hidden) return;
    m.hidden = true;
    const b = document.querySelector(`[data-menu="${m.id}"]`);
    if(b) b.setAttribute("aria-expanded", "false");
  });
}

function wireShell(){
  document.querySelectorAll("[data-menu]").forEach(btn => {
    const menu = document.getElementById(btn.dataset.menu);
    if(!menu) return;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = menu.hidden;
      _shellCloseMenus(menu);
      menu.hidden = !open;
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      if(open){ menu.classList.remove("pm-flip");
        const r = menu.getBoundingClientRect(); if(r.right > window.innerWidth - 4 || r.left < 4) menu.classList.add("pm-flip");
        const first = menu.querySelector(".pm-item:not([disabled])"); if(first) first.focus(); }
    });
    menu.addEventListener("click", (e) => {
      // an action closes the menu; switches and editable fields do not
      if(e.target.closest(".pm-item")){ menu.hidden = true; btn.setAttribute("aria-expanded", "false"); }
      e.stopPropagation();
    });
  });
  document.addEventListener("click", () => _shellCloseMenus(null));
  document.addEventListener("keydown", (e) => {
    if(e.key !== "Escape") return;
    const open = [...document.querySelectorAll(".pop-menu")].find(m => !m.hidden);
    if(!open) return;
    _shellCloseMenus(null);
    const b = document.querySelector(`[data-menu="${open.id}"]`);
    if(b) b.focus();
  });

  // Footer: version and year; About opens the disclaimer.
  const ver = document.getElementById("appVersion");
  if(ver && typeof SPACE_VERSION !== "undefined") ver.textContent = `SPACE v${SPACE_VERSION.major} · build ${SPACE_VERSION.build}`;
  const yr = document.getElementById("footYear"); if(yr) yr.textContent = String(new Date().getFullYear());
  const fa = document.getElementById("footAbout"); if(fa) fa.addEventListener("click", () => { if(typeof openDisclaimer === "function") openDisclaimer(); });

  // Light / dark theme (the page sets the saved choice before first paint).
  const tt = document.getElementById("themeToggle");
  const syncTheme = () => {
    const dark = document.documentElement.dataset.theme === "dark";
    if(tt){ const l = dark ? "Switch to light mode" : "Switch to dark mode"; tt.setAttribute("aria-label", l); tt.title = l;
      if(tt.classList.contains("pm-item")) tt.textContent = l; }       // it lives in the ··· menu
  };
  if(tt) tt.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("space.theme", next); } catch(e) {}
    syncTheme();
    if(window.PlanSync) PlanSync.renderStage();        // plan walls / labels use theme colours
  });
  syncTheme();

  // Score card: metric weights are an occasional edit, shown on demand.
  const wt = document.getElementById("weightsToggle"), card = document.getElementById("scoreCard");
  if(wt && card){
    wt.addEventListener("click", () => {
      const on = !card.classList.contains("show-weights");
      card.classList.toggle("show-weights", on);
      wt.setAttribute("aria-expanded", on ? "true" : "false");
      wt.textContent = on ? "Done" : "Weights";
    });
  }
}
