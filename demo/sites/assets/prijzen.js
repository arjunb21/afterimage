// The bakery's price list is loaded by JavaScript, like many shop systems do.
document.addEventListener("DOMContentLoaded", async () => {
  const list = document.getElementById("prijslijst");
  try {
    const r = await fetch("/api/prijzen.json");
    const { items } = await r.json();
    list.replaceChildren(
      ...items.map((i) => {
        const li = document.createElement("li");
        li.className = "prijs";
        const name = document.createElement("span");
        name.className = "naam";
        name.textContent = i.name;
        if (i.detail) {
          const d = document.createElement("small");
          d.textContent = ` (${i.detail})`;
          name.append(d);
        }
        const price = document.createElement("span");
        price.className = "bedrag";
        price.textContent = i.price;
        li.append(name, price);
        return li;
      }),
    );
  } catch {
    list.replaceChildren(Object.assign(document.createElement("li"), { textContent: "De prijzen konden niet worden geladen. Bel ons gerust." }));
  }
  list.setAttribute("aria-busy", "false");
});
