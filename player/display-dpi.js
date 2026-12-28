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
  const save = document.createElement("button");
  save.className = "apply";
  save.textContent = "Save DPI";
  root.append(heading, row, note, save);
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
    save.hidden = !selected || selected === stored;
    save.disabled = saving;
    note.textContent = message || (selected !== stored ?
      "Restart the adapter after saving. Video stays at 1080p." :
      "120 is the default. Higher DPI requests larger icons and text.");
  }
  async function read() {
    const r = await fetch("/zq-dpi.txt", {cache:"no-store", signal:AbortSignal.timeout(1500)});
    if (r.status === 404) return null;
    const text = await r.text();
    if (!r.ok || !/^(100|120|140|160)\n$/.test(text)) throw Error("DPI unavailable");
    return Number(text);
  }
  save.onclick = async () => {
    if (saving || !options.includes(selected) || selected === stored) return;
    generation++;
    saving = true;
    render("Saving on the adapter…");
    let message = "Couldn’t confirm the save. Check the connection and try again.";
    try {
      window.__zq.sendDpi(selected);
      for (const delay of [100, 250, 600]) {
        await new Promise(resolve => setTimeout(resolve, delay));
        if (await read() !== selected) continue;
        stored = selected;
        message = "Saved "+stored+" DPI. Restart the adapter to apply.";
        break;
      }
    } catch { /* A missing acknowledgement must never look like success. */ }
    saving = false;
    render(message);
  };
  return {root, async refresh() {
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
