(() => {
  const tabs = [...document.querySelectorAll("[data-market-monitor]")];
  const modules = {
    limit: { id: "limitMonitor", component: window.LongMaiLimitMonitor },
    disclosures: { id: "disclosuresMonitor", component: window.LongMaiDisclosures },
    overseas: { id: "overseasMonitor", component: window.LongMaiOverseas },
  };
  const mounted = new Set();
  let active = "limit";

  function open(name = active) {
    active = name;
    for (const tab of tabs) {
      const selected = tab.dataset.marketMonitor === name;
      tab.setAttribute("aria-pressed", String(selected));
      tab.classList.toggle("on", selected);
    }
    for (const [key, { id }] of Object.entries(modules)) {
      document.getElementById(id).hidden = key !== name;
    }
    if (mounted.has(name)) return;
    const { id, component } = modules[name];
    const root = document.getElementById(id);
    mounted.add(name);
    if (component) component.mount(root, window.LM.ST.selectedYmd);
    else root.textContent = "暂时无法加载这个监控模块，请刷新页面后重试。";
  }

  for (const tab of tabs) {
    tab.addEventListener("click", () => open(tab.dataset.marketMonitor));
  }
  for (const shortcut of document.querySelectorAll("[data-monitor-go]")) {
    shortcut.addEventListener("click", () => {
      active = shortcut.dataset.monitorGo;
      window.LM.switchTab("p07");
    });
  }
  window.LongMaiMarketMonitor = { open };
})();
