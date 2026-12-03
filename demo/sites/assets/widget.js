// The demo chat widget. Three ways to embed it, like real widgets do:
// data-mode="plain" (in the page), "shadow" (inside a shadow DOM), "embed" (a page inside an iframe).
// It asks the weekly-sync agent at POST /widget/ask and shows the answer word by word.
(() => {
  for (const host of document.querySelectorAll("[data-chat]")) {
    const mode = host.dataset.mode || "plain";
    const title = host.dataset.title || "ons";
    const root = mode === "shadow" ? host.attachShadow({ mode: "open" }) : host;
    if (mode === "shadow") {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "/assets/widget.css";
      root.append(link);
    }
    const make = (tag, cls, text) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text) e.textContent = text;
      return e;
    };
    const wrap = make("div", `chat chat--${mode}`);
    const panel = make("section", "chat-panel");
    panel.setAttribute("aria-label", `Chat met ${title}`);
    const head = make("p", "chat-head", `Chat met ${title}`);
    const log = make("div", "chat-log");
    log.setAttribute("aria-live", "polite");
    log.append(make("p", "chat-msg bot", "Hoi! Stel je vraag, dan help ik je meteen. / Ask me anything."));
    const form = make("form", "chat-form");
    const label = make("label", "chat-label", "Je vraag");
    const input = make("input", "chat-input");
    input.id = `chat-input-${Math.random().toString(36).slice(2, 8)}`;
    label.htmlFor = input.id;
    input.autocomplete = "off";
    input.placeholder = "Typ je vraag…";
    const send = make("button", "chat-send", "Verstuur");
    send.type = "submit";
    form.append(label, input, send);
    panel.append(head, log, form);

    if (mode === "embed") {
      wrap.append(panel);
    } else {
      const launcher = make("button", "chat-launcher", "Stel een vraag");
      launcher.type = "button";
      launcher.setAttribute("aria-expanded", "false");
      panel.hidden = true;
      launcher.addEventListener("click", () => {
        panel.hidden = !panel.hidden;
        launcher.setAttribute("aria-expanded", String(!panel.hidden));
        if (!panel.hidden) input.focus();
      });
      wrap.append(panel, launcher);
    }
    root.append(wrap);

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const q = input.value.trim();
      if (!q) return;
      input.value = "";
      send.disabled = true;
      log.append(make("p", "chat-msg user", q));
      const typing = make("p", "chat-typing", "…");
      log.append(typing);
      log.scrollTop = log.scrollHeight;
      let text;
      try {
        const r = await fetch("/widget/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: q }) });
        text = r.ok ? (await r.json()).answer : "Sorry, er ging iets mis. Probeer het later nog eens.";
      } catch {
        text = "Sorry, er ging iets mis. Probeer het later nog eens.";
      }
      typing.remove();
      const msg = make("p", "chat-msg bot");
      log.append(msg);
      const words = String(text).split(" ");
      let i = 0;
      const tick = setInterval(() => {
        msg.textContent += (i ? " " : "") + words[i++];
        log.scrollTop = log.scrollHeight;
        if (i >= words.length) {
          clearInterval(tick);
          send.disabled = false;
        }
      }, 40);
    });
  }
})();
