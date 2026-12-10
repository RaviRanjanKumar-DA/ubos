const KEY = 'ubos.theme';

/** Runs before the first paint on app pages, so a dark choice never flashes white. */
export const THEME_BOOT = `try{if(/^\\/(app|console)(\\/|$)/.test(location.pathname)){var t=localStorage.getItem('${KEY}');if(t!=='light'&&t!=='dark')t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.dataset.theme=t}}catch(e){}`;
