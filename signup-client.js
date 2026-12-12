const photoInput = document.getElementById("photo-input");
const photoPreview = document.getElementById("photo-preview");
const form = document.getElementById("signup-form");
const msgBox = document.getElementById("form-message");

let avatarDataUrl = null;

photoInput?.addEventListener("change", () => {
  const file = photoInput.files?.[0];
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) {
    msgBox.textContent = "Fotka nesmí být větší než 2 MB.";
    msgBox.classList.add("visible");
    photoInput.value = "";
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    avatarDataUrl = String(reader.result || "");
    photoPreview.innerHTML = `<img src="${avatarDataUrl}" alt="Náhled profilové fotky">`;
  };
  reader.readAsDataURL(file);
});

form?.addEventListener("submit", async (e) => {
  e.preventDefault();
  msgBox.classList.remove("visible");

  const payload = {
    displayName: document.getElementById("display-name").value.trim(),
    username: document.getElementById("username").value.trim(),
    password: document.getElementById("password").value,
    avatarDataUrl
  };

  try {
    const res = await fetch("/api/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) {
      msgBox.style.background = "#fff0ef";
      msgBox.style.color = "#a32b25";
      msgBox.textContent = data.error || "Registrace se nezdařila.";
      msgBox.classList.add("visible");
      return;
    }

    msgBox.style.background = "#edf8f1";
    msgBox.style.color = "#246842";
    msgBox.textContent = "Žádost byla odeslána. Počkejte, až účet schválí administrátor.";
    msgBox.classList.add("visible");
    form.reset();
    photoPreview.textContent = "+";
    avatarDataUrl = null;
  } catch {
    msgBox.style.background = "#fff0ef";
    msgBox.style.color = "#a32b25";
    msgBox.textContent = "Chyba spojení se serverem.";
    msgBox.classList.add("visible");
  }
});
