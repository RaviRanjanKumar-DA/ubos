/** Runs before the first paint, so a dark choice never flashes white (same storage key as the website's app pages). */
export const THEME_BOOT = `try{var t=localStorage.getItem('ubos.theme');if(t!=='light'&&t!=='dark')t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.dataset.theme=t}catch(e){}`;
