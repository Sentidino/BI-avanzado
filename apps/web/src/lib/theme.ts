/** Los tres fondos de la app. El elegido se guarda en el navegador de cada usuario. */
export const THEMES = ["claro", "cielo", "oscuro"] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_STORAGE_KEY = "sentidino-tema";
export const THEME_EVENT = "sentidino:tema";

export function isTheme(value: unknown): value is Theme {
  return typeof value === "string" && (THEMES as readonly string[]).includes(value);
}

/**
 * Se ejecuta en <head>, antes de pintar, para que no haya parpadeo: aplica el tema guardado
 * o, si no hay ninguno, el claro u oscuro que prefiera el sistema.
 */
export const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem(${JSON.stringify(
  THEME_STORAGE_KEY,
)});if(${JSON.stringify(THEMES)}.indexOf(t)<0){t=matchMedia("(prefers-color-scheme: dark)").matches?"oscuro":"claro"}document.documentElement.dataset.theme=t}catch(e){document.documentElement.dataset.theme="claro"}})()`;
