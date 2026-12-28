// Paired view-area firmware only. The box owns this preference across browsers.
function displayDpiPanel() {
  const root = document.createElement("section");
  root.id = "zq-dpi";
  const heading = document.createElement("h4");
  heading.textContent = "CarPlay DPI";
  const row = document.createElement("div");
  row.className = "row";
  const note = document.createElement("div");
  note.className = "info";
  note.setAttribute("role", "status");
  root.append(heading, row, note);
  const options = [100, 120, 140, 160];
  let selected, stored, saving = false, generation = 0;
  const buttons = options.map(dpi => {
    const button = document.createElement("button");
    button.textContent = String(dpi);
    button.style.padding = "0 8px";
    button.onclick = () => { selected = dpi; render(); };
    row.appendChild(button);
    return button;
  });
  function render(message) {
    buttons.forEach((button, i) => {
      button.className = selected === options[i] ? "on" : "";
      button.setAttribute("aria-pressed", String(selected === options[i]));
      button.disabled = saving;
    });
    note.textContent = message || (selected !== stored ?
      "Restart the adapter after saving to apply DPI. Video stays at 1080p." :
      "DPI changes the requested size of icons and text. Video stays at 1080p.");
  }
  async function read() {
    const r = await fetch("/zq-dpi.txt", {cache:"no-store", signal:AbortSignal.timeout(1500)});
    if (r.status === 404) return null;
    const text = await r.text();
    if (!r.ok || !/^(100|120|140|160)\n$/.test(text)) throw Error("DPI unavailable");
    return Number(text);
  }
  async function save() {
    if (saving) return false;
    if (!options.includes(selected) || selected === stored) return true;
    generation++;
    saving = true;
    render("Saving on the adapter…");
    try {
      // The adapter may commit the change even if every confirmation is lost.
      stored = undefined;
      window.__zq.sendDpi(selected);
      for (const delay of [100, 250, 600]) {
        await new Promise(resolve => setTimeout(resolve, delay));
        try {
          if (await read() !== selected) continue;
        } catch { continue; }
        stored = selected;
        return true;
      }
    } catch { /* No control connection. Keep the selection for a retry. */ }
    finally {
      saving = false;
      render(stored === selected ? "Saved "+stored+" DPI. Restart the adapter to apply." :
        "Couldn’t confirm DPI. Check the connection and try again.");
    }
    return false;
  }
  return {root, save, async refresh() {
    if (saving) return;
    const id = ++generation;
    stored = selected = undefined;
    render("Reading adapter settings…");
    try {
      const value = await read();
      if (generation !== id) return;
      stored = value ?? 120;
      selected ??= stored;
      render();
    } catch {
      if (generation === id) render("Current DPI unavailable. Choose a value to set it.");
    }
  }};
}
