// Light and dark. Follows the computer's setting until the button is used.
import { $ } from "./core.js";

const systemDark = matchMedia("(prefers-color-scheme: dark)");
const isDark = () => ({ dark: true, light: false })[document.documentElement.dataset.theme] ?? systemDark.matches;
function drawTheme() {
  const label = isDark() ? "Switch to light mode" : "Switch to dark mode";
  $("#theme").setAttribute("aria-label", label);
  $("#theme").title = label;
  $("#theme path").setAttribute("d", isDark()
    ? "M8 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6M8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3 3l1 1M12 12l1 1M3 13l1-1M12 4l1-1"
    : "M13.5 9.5A6 6 0 0 1 6.5 2.5a6 6 0 1 0 7 7z");
}
$("#theme").addEventListener("click", () => {
  const next = isDark() ? "light" : "dark";
  localStorage.setItem("theme", next);
  document.documentElement.dataset.theme = next;
  drawTheme();
});
systemDark.addEventListener("change", drawTheme);
drawTheme();

